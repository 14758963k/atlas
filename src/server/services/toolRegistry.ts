import { Type, type FunctionDeclaration } from '@google/genai';
import fs from 'node:fs';
import path from 'node:path';
import type { ToolDefinition } from '../../shared/types.ts';
import { ValidationError } from '../utils/errors.ts';
import {
  WORKSPACE_ROOT,
  requireNonEmptyString,
  resolveWorkspacePath,
  validateImageFilePath,
  validateNoteFilePath,
  validateOmegaCdnImageUrl,
} from '../utils/validation.ts';

export interface RegisteredTool {
  definition: Omit<ToolDefinition, 'enabled'>;
  declaration: FunctionDeclaration;
  execute: (args: Record<string, unknown>) => Promise<unknown>;
}

/**
 * Safe recursive-descent mathematical expression evaluator (no eval / no Function).
 */
function evaluateMathExpression(exprRaw: string): number {
  const expr = exprRaw.trim();
  if (expr.length === 0 || expr.length > 300) {
    throw new ValidationError('Expression must be between 1 and 300 characters.');
  }

  type Token =
    | { type: 'num'; value: number }
    | { type: 'ident'; value: string }
    | { type: 'op'; value: string }
    | { type: 'paren'; value: '(' | ')' }
    | { type: 'comma' };

  const tokens: Token[] = [];
  let i = 0;

  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let numStr = '';
      let dotCount = 0;
      while (i < expr.length && /[0-9.]/.test(expr[i])) {
        if (expr[i] === '.') dotCount++;
        if (dotCount > 1) throw new ValidationError('Invalid numeric literal in expression.');
        numStr += expr[i++];
      }
      const num = Number(numStr);
      if (!Number.isFinite(num)) throw new ValidationError('Invalid number in expression.');
      tokens.push({ type: 'num', value: num });
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      let ident = '';
      while (i < expr.length && /[a-zA-Z0-9_]/.test(expr[i])) {
        ident += expr[i++];
      }
      tokens.push({ type: 'ident', value: ident.toLowerCase() });
      continue;
    }
    if ('+-*/%^'.includes(ch)) {
      tokens.push({ type: 'op', value: ch });
      i++;
      continue;
    }
    if (ch === '(' || ch === ')') {
      tokens.push({ type: 'paren', value: ch });
      i++;
      continue;
    }
    if (ch === ',') {
      tokens.push({ type: 'comma' });
      i++;
      continue;
    }
    throw new ValidationError(`Unsupported character "${ch}" in expression.`);
  }

  let pos = 0;
  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  const functions: Record<string, (...args: number[]) => number> = {
    sqrt: (a) => {
      if (a < 0) throw new ValidationError('Square root of negative number is undefined.');
      return Math.sqrt(a);
    },
    abs: (a) => Math.abs(a),
    round: (a) => Math.round(a),
    floor: (a) => Math.floor(a),
    ceil: (a) => Math.ceil(a),
    sin: (a) => Math.sin(a),
    cos: (a) => Math.cos(a),
    tan: (a) => Math.tan(a),
    log: (a) => Math.log10(a),
    ln: (a) => Math.log(a),
    min: (...a) => Math.min(...a),
    max: (...a) => Math.max(...a),
    pow: (a, b) => Math.pow(a, b),
  };

  function parseExpression(): number {
    let left = parseTerm();
    while (peek()?.type === 'op' && (peek() as { type: 'op'; value: string }).value.match(/^[+-]$/)) {
      const op = (consume() as { type: 'op'; value: string }).value;
      const right = parseTerm();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  function parseTerm(): number {
    let left = parsePower();
    while (
      peek()?.type === 'op' &&
      (peek() as { type: 'op'; value: string }).value.match(/^[*\/%]$/)
    ) {
      const op = (consume() as { type: 'op'; value: string }).value;
      const right = parsePower();
      if ((op === '/' || op === '%') && right === 0) {
        throw new ValidationError('Division by zero is not permitted.');
      }
      left = op === '*' ? left * right : op === '/' ? left / right : left % right;
    }
    return left;
  }

  function parsePower(): number {
    const base = parseUnary();
    if (peek()?.type === 'op' && (peek() as { type: 'op'; value: string }).value === '^') {
      consume();
      const exp = parsePower();
      return Math.pow(base, exp);
    }
    return base;
  }

  function parseUnary(): number {
    if (peek()?.type === 'op' && (peek() as { type: 'op'; value: string }).value === '-') {
      consume();
      return -parseUnary();
    }
    if (peek()?.type === 'op' && (peek() as { type: 'op'; value: string }).value === '+') {
      consume();
      return parseUnary();
    }
    return parsePrimary();
  }

  function parsePrimary(): number {
    const token = peek();
    if (!token) throw new ValidationError('Unexpected end of mathematical expression.');

    if (token.type === 'num') {
      consume();
      return token.value;
    }

    if (token.type === 'ident') {
      consume();
      if (token.value === 'pi') return Math.PI;
      if (token.value === 'e') return Math.E;

      const fn = functions[token.value];
      if (!fn) {
        throw new ValidationError(`Unknown mathematical identifier "${token.value}".`);
      }
      const next = consume();
      if (!next || next.type !== 'paren' || next.value !== '(') {
        throw new ValidationError(`Expected "(" after function "${token.value}".`);
      }
      const args: number[] = [];
      if (!(peek()?.type === 'paren' && (peek() as { type: 'paren'; value: string }).value === ')')) {
        args.push(parseExpression());
        while (peek()?.type === 'comma') {
          consume();
          args.push(parseExpression());
        }
      }
      const close = consume();
      if (!close || close.type !== 'paren' || close.value !== ')') {
        throw new ValidationError(`Expected ")" closing function "${token.value}".`);
      }
      return fn(...args);
    }

    if (token.type === 'paren' && token.value === '(') {
      consume();
      const val = parseExpression();
      const close = consume();
      if (!close || close.type !== 'paren' || close.value !== ')') {
        throw new ValidationError('Mismatched parentheses in expression.');
      }
      return val;
    }

    throw new ValidationError('Invalid token in mathematical expression.');
  }

  const result = parseExpression();
  if (pos < tokens.length) {
    throw new ValidationError('Unexpected trailing tokens in mathematical expression.');
  }
  if (!Number.isFinite(result)) {
    throw new ValidationError('Expression evaluated to a non-finite number.');
  }
  return result;
}

function walkWorkspaceFiles(dir: string, results: Array<{ path: string; type: 'file' | 'directory'; sizeBytes: number; modifiedAt: string }>, depth = 0): void {
  if (depth > 5 || results.length >= 250) return;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (results.length >= 250) break;
    if (entry.name.startsWith('.')) continue;
    const fullPath = path.join(dir, entry.name);
    const stat = fs.statSync(fullPath);
    const relPath = path.relative(WORKSPACE_ROOT, fullPath).replaceAll('\\', '/');
    if (entry.isDirectory()) {
      results.push({
        path: relPath,
        type: 'directory',
        sizeBytes: 0,
        modifiedAt: stat.mtime.toISOString(),
      });
      walkWorkspaceFiles(fullPath, results, depth + 1);
    } else if (entry.isFile()) {
      results.push({
        path: relPath,
        type: 'file',
        sizeBytes: stat.size,
        modifiedAt: stat.mtime.toISOString(),
      });
    }
  }
}

class ToolRegistry {
  private readonly tools = new Map<string, RegisteredTool>();

  register(tool: RegisteredTool): void {
    this.tools.set(tool.definition.name, tool);
  }

  get(name: string): RegisteredTool | undefined {
    return this.tools.get(name);
  }

  listDefinitions(enabledToolNames: string[]): ToolDefinition[] {
    const enabledSet = new Set(enabledToolNames);
    return Array.from(this.tools.values()).map((tool) => ({
      ...tool.definition,
      enabled: enabledSet.has(tool.definition.name),
    }));
  }

  getGeminiDeclarations(allowedToolNames: string[], enabledToolNames: string[]): FunctionDeclaration[] {
    const allowed = new Set(allowedToolNames);
    const enabled = new Set(enabledToolNames);
    const declarations: FunctionDeclaration[] = [];

    for (const tool of this.tools.values()) {
      if (allowed.has(tool.definition.name) && enabled.has(tool.definition.name)) {
        declarations.push(tool.declaration);
      }
    }
    return declarations;
  }
}

export const toolRegistry = new ToolRegistry();

toolRegistry.register({
  definition: {
    name: 'get_current_time',
    label: 'Get Current Time',
    description: 'Returns the current server UTC time and optional formatted IANA timezone timestamp.',
    category: 'utility',
    requiresApproval: false,
    parameters: [
      {
        name: 'timezone',
        type: 'string',
        required: false,
        description: 'Optional IANA timezone (e.g., America/Los_Angeles, Europe/London, UTC).',
        defaultValue: 'UTC',
      },
    ],
  },
  declaration: {
    name: 'get_current_time',
    description: 'Get the current date and time in UTC and an optional IANA timezone.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        timezone: {
          type: Type.STRING,
          description: 'Optional IANA timezone name such as UTC or America/New_York.',
        },
      },
    },
  },
  execute: async (args) => {
    const tz =
      typeof args.timezone === 'string' && args.timezone.trim().length > 0
        ? args.timezone.trim()
        : 'UTC';
    const now = new Date();
    let localized: string;
    try {
      localized = new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        dateStyle: 'full',
        timeStyle: 'long',
      }).format(now);
    } catch {
      throw new ValidationError(`Invalid IANA timezone "${tz}".`);
    }
    return {
      isoUtc: now.toISOString(),
      timezone: tz,
      formatted: localized,
      unixEpochSeconds: Math.floor(now.getTime() / 1000),
    };
  },
});

toolRegistry.register({
  definition: {
    name: 'calculator',
    label: 'Safe Calculator',
    description:
      'Evaluates arithmetic and scientific expressions (+, -, *, /, %, ^, sqrt, abs, round, sin, cos, log, ln, pi, e) without code execution.',
    category: 'utility',
    requiresApproval: false,
    parameters: [
      {
        name: 'expression',
        type: 'string',
        required: true,
        description: 'Mathematical expression to evaluate, e.g. "(125 * 1.08) + sqrt(144)".',
      },
    ],
  },
  declaration: {
    name: 'calculator',
    description: 'Safely evaluate a mathematical expression.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        expression: {
          type: Type.STRING,
          description: 'Mathematical expression to evaluate.',
        },
      },
      required: ['expression'],
    },
  },
  execute: async (args) => {
    const expression = requireNonEmptyString(args.expression, 'expression', 300);
    const result = evaluateMathExpression(expression);
    return {
      expression,
      result,
    };
  },
});

toolRegistry.register({
  definition: {
    name: 'list_workspace_files',
    label: 'List Workspace Files',
    description: 'Lists files and folders inside the confined ATLAS application workspace directory.',
    category: 'workspace_read',
    requiresApproval: false,
    parameters: [
      {
        name: 'subpath',
        type: 'string',
        required: false,
        description: 'Optional relative folder path inside the workspace (defaults to root).',
        defaultValue: '.',
      },
    ],
  },
  declaration: {
    name: 'list_workspace_files',
    description: 'List files and directories inside the ATLAS workspace directory.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        subpath: {
          type: Type.STRING,
          description: 'Relative subfolder inside the workspace. Leave empty or "." for root.',
        },
      },
    },
  },
  execute: async (args) => {
    const subpath = typeof args.subpath === 'string' ? args.subpath : '.';
    const { absolutePath, relativePath } = resolveWorkspacePath(subpath, true);
    if (!fs.existsSync(absolutePath)) {
      throw new ValidationError(`Workspace directory "${relativePath}" does not exist.`);
    }
    const stat = fs.statSync(absolutePath);
    if (!stat.isDirectory()) {
      throw new ValidationError(`"${relativePath}" is not a directory.`);
    }
    const items: Array<{
      path: string;
      type: 'file' | 'directory';
      sizeBytes: number;
      modifiedAt: string;
    }> = [];
    walkWorkspaceFiles(absolutePath, items);
    return {
      basePath: relativePath,
      count: items.length,
      entries: items,
    };
  },
});

toolRegistry.register({
  definition: {
    name: 'read_workspace_file',
    label: 'Read Workspace File',
    description: 'Reads UTF-8 text content from a file inside the ATLAS workspace (up to 200 KB).',
    category: 'workspace_read',
    requiresApproval: false,
    parameters: [
      {
        name: 'path',
        type: 'string',
        required: true,
        description: 'Relative file path inside the workspace, e.g. "README.md".',
      },
    ],
  },
  declaration: {
    name: 'read_workspace_file',
    description: 'Read a text file inside the ATLAS workspace directory.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        path: {
          type: Type.STRING,
          description: 'Relative path to the file inside the workspace.',
        },
      },
      required: ['path'],
    },
  },
  execute: async (args) => {
    const filePath = requireNonEmptyString(args.path, 'path', 300);
    const { absolutePath, relativePath } = resolveWorkspacePath(filePath, false);
    if (!fs.existsSync(absolutePath)) {
      throw new ValidationError(`Workspace file "${relativePath}" does not exist.`);
    }
    const stat = fs.statSync(absolutePath);
    if (!stat.isFile()) {
      throw new ValidationError(`"${relativePath}" is not a file.`);
    }
    if (stat.size > 200 * 1024) {
      throw new ValidationError(`File "${relativePath}" exceeds the 200 KB safe read limit.`);
    }
    const content = fs.readFileSync(absolutePath, 'utf8');
    return {
      path: relativePath,
      sizeBytes: stat.size,
      modifiedAt: stat.mtime.toISOString(),
      content,
    };
  },
});

toolRegistry.register({
  definition: {
    name: 'search_workspace_files',
    label: 'Search Workspace Files',
    description: 'Searches filenames and text file contents inside the ATLAS workspace for a keyword or phrase.',
    category: 'workspace_read',
    requiresApproval: false,
    parameters: [
      {
        name: 'query',
        type: 'string',
        required: true,
        description: 'Case-insensitive search text.',
      },
    ],
  },
  declaration: {
    name: 'search_workspace_files',
    description: 'Search filenames and file contents inside the ATLAS workspace.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: 'Search query string.',
        },
      },
      required: ['query'],
    },
  },
  execute: async (args) => {
    const query = requireNonEmptyString(args.query, 'query', 200).toLowerCase();
    const entries: Array<{
      path: string;
      type: 'file' | 'directory';
      sizeBytes: number;
      modifiedAt: string;
    }> = [];
    walkWorkspaceFiles(WORKSPACE_ROOT, entries);

    const matches: Array<{
      path: string;
      matchedIn: 'filename' | 'content';
      lineNumber?: number;
      snippet?: string;
    }> = [];

    for (const entry of entries) {
      if (matches.length >= 50) break;
      if (entry.path.toLowerCase().includes(query)) {
        matches.push({ path: entry.path, matchedIn: 'filename' });
      }
      if (entry.type === 'file' && entry.sizeBytes <= 200 * 1024) {
        const abs = path.join(WORKSPACE_ROOT, entry.path);
        const text = fs.readFileSync(abs, 'utf8');
        const lines = text.split(/\r?\n/);
        for (let idx = 0; idx < lines.length; idx++) {
          if (lines[idx].toLowerCase().includes(query)) {
            matches.push({
              path: entry.path,
              matchedIn: 'content',
              lineNumber: idx + 1,
              snippet: lines[idx].trim().slice(0, 220),
            });
            if (matches.length >= 50) break;
          }
        }
      }
    }

    return {
      query,
      matchCount: matches.length,
      matches,
    };
  },
});

toolRegistry.register({
  definition: {
    name: 'create_workspace_note',
    label: 'Create Workspace Note',
    description:
      'Creates or overwrites a safe text note (.md, .txt, .json, .csv) inside the ATLAS workspace. Always requires explicit user approval.',
    category: 'workspace_write',
    requiresApproval: true,
    parameters: [
      {
        name: 'path',
        type: 'string',
        required: true,
        description: 'Relative path inside workspace, e.g. "notes/architecture-summary.md".',
      },
      {
        name: 'content',
        type: 'string',
        required: true,
        description: 'UTF-8 text content to write into the workspace note.',
      },
    ],
  },
  declaration: {
    name: 'create_workspace_note',
    description:
      'Request creating a text note (.md, .txt, .json, .csv) inside the ATLAS workspace. Requires user approval before writing.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        path: {
          type: Type.STRING,
          description: 'Relative path for the note inside the workspace (e.g. "notes/plan.md").',
        },
        content: {
          type: Type.STRING,
          description: 'Text content of the note.',
        },
      },
      required: ['path', 'content'],
    },
  },
  execute: async (args) => {
    const rawPath = requireNonEmptyString(args.path, 'path', 300);
    const content = requireNonEmptyString(args.content, 'content', 100000);
    const { absolutePath, relativePath } = validateNoteFilePath(rawPath);

    fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
    fs.writeFileSync(absolutePath, content, 'utf8');
    const stat = fs.statSync(absolutePath);

    return {
      path: relativePath,
      bytesWritten: stat.size,
      writtenAt: stat.mtime.toISOString(),
    };
  },
});

toolRegistry.register({
  definition: {
    name: 'save_workspace_image',
    label: 'Save Generated Image to Workspace',
    description:
      'Downloads a verified OmegaTech CDN image and saves it inside the confined ATLAS workspace/images/ directory. Always requires explicit user approval.',
    category: 'workspace_write',
    requiresApproval: true,
    parameters: [
      {
        name: 'imageUrl',
        type: 'string',
        required: true,
        description: 'HTTPS image URL hosted on cdn.omegatech.app.',
      },
      {
        name: 'path',
        type: 'string',
        required: true,
        description: 'Relative workspace path (e.g. "images/concept.png").',
      },
    ],
  },
  declaration: {
    name: 'save_workspace_image',
    description:
      'Request saving a verified OmegaTech CDN image into the ATLAS workspace/images/ folder. Requires user approval.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        imageUrl: {
          type: Type.STRING,
          description: 'Verified OmegaTech CDN HTTPS image URL.',
        },
        path: {
          type: Type.STRING,
          description: 'Relative workspace path (e.g. "images/render.png").',
        },
      },
      required: ['imageUrl', 'path'],
    },
  },
  execute: async (args) => {
    const rawUrl = requireNonEmptyString(args.imageUrl, 'imageUrl', 2000);
    const rawPath = requireNonEmptyString(args.path, 'path', 300);
    let currentUrl = validateOmegaCdnImageUrl(rawUrl);
    const { absolutePath, relativePath } = validateImageFilePath(rawPath);

    let res: Response | null = null;
    for (let hop = 0; hop < 4; hop++) {
      const attempt = await fetch(currentUrl, {
        redirect: 'manual',
        signal: AbortSignal.timeout(20000),
      });
      if (attempt.status >= 300 && attempt.status < 400) {
        const location = attempt.headers.get('location');
        if (!location) {
          throw new ValidationError('Image redirect did not provide a Location header.');
        }
        const resolvedRedirect = new URL(location, currentUrl).toString();
        currentUrl = validateOmegaCdnImageUrl(resolvedRedirect);
        continue;
      }
      res = attempt;
      break;
    }

    if (!res) {
      throw new ValidationError('Exceeded maximum safe image redirects.');
    }
    if (!res.ok) {
      throw new ValidationError(`Failed to fetch generated image (HTTP ${res.status}).`);
    }

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const allowedMime =
      contentType.startsWith('image/png') ||
      contentType.startsWith('image/jpeg') ||
      contentType.startsWith('image/webp') ||
      contentType.startsWith('image/gif');
    if (!allowedMime) {
      throw new ValidationError(
        `Unexpected content-type "${contentType || 'unknown'}" returned from image URL.`
      );
    }

    const arrayBuf = await res.arrayBuffer();
    if (arrayBuf.byteLength === 0 || arrayBuf.byteLength > 15 * 1024 * 1024) {
      throw new ValidationError('Downloaded image size is empty or exceeds the 15 MB limit.');
    }

    fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
    fs.writeFileSync(absolutePath, Buffer.from(arrayBuf));
    const stat = fs.statSync(absolutePath);

    return {
      path: relativePath,
      bytesWritten: stat.size,
      sourceUrl: currentUrl,
      contentType,
      writtenAt: stat.mtime.toISOString(),
    };
  },
});

