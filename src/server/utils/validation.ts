import path from 'node:path';
import { SecurityError, ValidationError } from './errors.ts';

export const WORKSPACE_ROOT = path.resolve(process.cwd(), 'workspace');

export function requireNonEmptyString(
  value: unknown,
  fieldName: string,
  maxLength = 4000
): string {
  if (typeof value !== 'string') {
    throw new ValidationError(`${fieldName} must be a string.`);
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    throw new ValidationError(`${fieldName} cannot be empty.`);
  }
  if (trimmed.length > maxLength) {
    throw new ValidationError(`${fieldName} exceeds maximum length of ${maxLength} characters.`);
  }
  return trimmed;
}

export function optionalString(
  value: unknown,
  fieldName: string,
  maxLength = 20000
): string | null {
  if (value === undefined || value === null || value === '') {
    return null;
  }
  if (typeof value !== 'string') {
    throw new ValidationError(`${fieldName} must be a string.`);
  }
  if (value.length > maxLength) {
    throw new ValidationError(`${fieldName} exceeds maximum length of ${maxLength} characters.`);
  }
  return value;
}

export function requireEnum<T extends string>(
  value: unknown,
  allowed: readonly T[],
  fieldName: string
): T {
  if (typeof value !== 'string' || !allowed.includes(value as T)) {
    throw new ValidationError(`${fieldName} must be one of: ${allowed.join(', ')}.`);
  }
  return value as T;
}

export function optionalBoolean(value: unknown, fallback: boolean, fieldName: string): boolean {
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') {
    throw new ValidationError(`${fieldName} must be a boolean.`);
  }
  return value;
}

export function resolveWorkspacePath(relativeInput: string, allowRoot = false): {
  absolutePath: string;
  relativePath: string;
} {
  if (typeof relativeInput !== 'string') {
    throw new ValidationError('Path must be a string.');
  }

  const normalizedInput = relativeInput.trim().replaceAll('\\', '/');

  if (normalizedInput.includes('\0')) {
    throw new SecurityError('Invalid null byte detected in workspace path.');
  }

  if (path.isAbsolute(normalizedInput) || /^[a-zA-Z]:/.test(normalizedInput)) {
    throw new SecurityError('Absolute paths are not permitted. Use a relative path inside the workspace.');
  }

  const stripped = normalizedInput === '' || normalizedInput === '.' ? '' : normalizedInput;
  if (!allowRoot && stripped === '') {
    throw new ValidationError('A relative file path is required.');
  }

  const resolved = path.resolve(WORKSPACE_ROOT, stripped);

  if (resolved !== WORKSPACE_ROOT && !resolved.startsWith(WORKSPACE_ROOT + path.sep)) {
    throw new SecurityError('Path traversal outside the workspace directory is blocked.');
  }

  const rel = path.relative(WORKSPACE_ROOT, resolved).replaceAll('\\', '/');
  return {
    absolutePath: resolved,
    relativePath: rel === '' ? '.' : rel,
  };
}

export function validateNoteFilePath(relativeInput: string): {
  absolutePath: string;
  relativePath: string;
} {
  const { absolutePath, relativePath } = resolveWorkspacePath(relativeInput, false);
  const ext = path.extname(relativePath).toLowerCase();
  const allowedExts = ['.md', '.txt', '.json', '.csv'];
  if (!allowedExts.includes(ext)) {
    throw new ValidationError(
      `Workspace notes must use a safe text extension (${allowedExts.join(', ')}).`
    );
  }
  const base = path.basename(relativePath);
  if (base.startsWith('.')) {
    throw new SecurityError('Hidden dotfiles cannot be created through workspace note tools.');
  }
  return { absolutePath, relativePath };
}

export function validateProviderBaseUrl(
  urlStr: string,
  options: { allowLocalhost: boolean }
): string {
  let parsed: URL;
  try {
    parsed = new URL(urlStr.trim());
  } catch {
    throw new ValidationError('Base URL must be a valid http(s) URL.');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new SecurityError('Provider URL must use http:// or https://.');
  }

  const host = parsed.hostname.toLowerCase();
  const unbracketed = host.replace(/^\[|\]$/g, '');

  // Always block link-local cloud metadata and unspecified endpoints (SSRF protection)
  if (
    unbracketed === '169.254.169.254' ||
    unbracketed === 'metadata.google.internal' ||
    unbracketed.startsWith('169.254.') ||
    unbracketed === '0.0.0.0' ||
    unbracketed === '::' ||
    unbracketed.startsWith('fe80:') ||
    unbracketed.startsWith('::ffff:169.254.')
  ) {
    throw new SecurityError('Link-local, unspecified, and cloud metadata addresses are blocked.');
  }

  const isLocalHost =
    unbracketed === 'localhost' ||
    unbracketed === '127.0.0.1' ||
    unbracketed.startsWith('127.') ||
    unbracketed === '::1' ||
    unbracketed === '::ffff:127.0.0.1';

  const isPrivateNetwork =
    /^10\./.test(unbracketed) ||
    /^192\.168\./.test(unbracketed) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(unbracketed) ||
    /^::ffff:(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[0-1])\.)/.test(unbracketed) ||
    (unbracketed.includes(':') && (unbracketed.startsWith('fc') || unbracketed.startsWith('fd')));

  if (!options.allowLocalhost) {
    if (isLocalHost || isPrivateNetwork) {
      throw new SecurityError(
        'Private or loopback IP addresses require marking the provider as local.'
      );
    }
    if (parsed.protocol !== 'https:') {
      throw new ValidationError('Remote cloud provider endpoints must use HTTPS.');
    }
  }

  return parsed.toString().replace(/\/+$/, '');
}

export function validateImageFilePath(relativeInput: string): {
  absolutePath: string;
  relativePath: string;
} {
  const { absolutePath, relativePath } = resolveWorkspacePath(relativeInput, false);
  const ext = path.extname(relativePath).toLowerCase();
  const allowedExts = ['.png', '.jpg', '.jpeg', '.webp'];
  if (!allowedExts.includes(ext)) {
    throw new ValidationError(
      `Saved workspace images must use an image extension (${allowedExts.join(', ')}).`
    );
  }
  const base = path.basename(relativePath);
  if (base.startsWith('.')) {
    throw new SecurityError('Hidden dotfiles cannot be created through workspace image tools.');
  }
  return { absolutePath, relativePath };
}

export function validateOmegaCdnImageUrl(urlStr: string): string {
  let parsed: URL;
  try {
    parsed = new URL(urlStr.trim());
  } catch {
    throw new ValidationError('imageUrl must be a valid HTTPS URL.');
  }
  if (parsed.protocol !== 'https:') {
    throw new SecurityError('Image download URL must use HTTPS.');
  }
  const host = parsed.hostname.toLowerCase();
  const allowedHosts = ['cdn.omegatech.app', 'cdns.omegatech.app', 'api.omegatech.app'];
  if (!allowedHosts.includes(host)) {
    throw new SecurityError(
      `Image download host "${host}" is not on the verified OmegaTech CDN allowlist.`
    );
  }
  return parsed.toString();
}


