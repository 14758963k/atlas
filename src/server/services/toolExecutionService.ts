import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ToolExecutionRecord, WorkspaceFileEntry } from '../../shared/types.ts';
import { getDb } from '../db/database.ts';
import { NotFoundError, ValidationError } from '../utils/errors.ts';
import {
  WORKSPACE_ROOT,
  resolveWorkspacePath,
  validateImageFilePath,
  validateNoteFilePath,
  validateOmegaCdnImageUrl,
} from '../utils/validation.ts';
import { recordActivity } from './activityService.ts';
import { getSettings } from './settingsService.ts';
import { toolRegistry } from './toolRegistry.ts';

interface ToolExecutionRow {
  id: string;
  tool_name: string;
  input_json: string;
  status: ToolExecutionRecord['status'];
  requires_approval: number;
  result_json: string | null;
  error_message: string | null;
  duration_ms: number | null;
  conversation_id: string | null;
  message_id: string | null;
  task_id: string | null;
  agent_id: string;
  created_at: string;
  executed_at: string | null;
}

function safeJsonParse(raw: string | null): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

export function mapToolExecutionRow(row: ToolExecutionRow): ToolExecutionRecord {
  return {
    id: row.id,
    toolName: row.tool_name,
    input: (safeJsonParse(row.input_json) as Record<string, unknown>) ?? {},
    status: row.status,
    requiresApproval: row.requires_approval === 1,
    result: safeJsonParse(row.result_json),
    errorMessage: row.error_message,
    durationMs: row.duration_ms,
    conversationId: row.conversation_id,
    messageId: row.message_id,
    taskId: row.task_id,
    agentId: row.agent_id,
    createdAt: row.created_at,
    executedAt: row.executed_at,
  };
}

export function listToolExecutions(options?: {
  status?: string;
  limit?: number;
}): ToolExecutionRecord[] {
  const db = getDb();
  const clauses: string[] = [];
  const params: unknown[] = [];

  if (options?.status && options.status !== 'all') {
    clauses.push('status = ?');
    params.push(options.status);
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const limit = Math.min(Math.max(options?.limit ?? 100, 1), 300);
  params.push(limit);

  const rows = db
    .prepare(
      `SELECT id, tool_name, input_json, status, requires_approval, result_json, error_message,
              duration_ms, conversation_id, message_id, task_id, agent_id, created_at, executed_at
       FROM tool_executions
       ${whereSql}
       ORDER BY created_at DESC
       LIMIT ?`
    )
    .all(...params) as ToolExecutionRow[];

  return rows.map(mapToolExecutionRow);
}

export function getToolExecutionById(id: string): ToolExecutionRecord {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT id, tool_name, input_json, status, requires_approval, result_json, error_message,
              duration_ms, conversation_id, message_id, task_id, agent_id, created_at, executed_at
       FROM tool_executions
       WHERE id = ?`
    )
    .get(id) as ToolExecutionRow | undefined;

  if (!row) {
    throw new NotFoundError('Tool execution record not found.');
  }
  return mapToolExecutionRow(row);
}

export function getToolExecutionsForMessage(messageId: string): ToolExecutionRecord[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id, tool_name, input_json, status, requires_approval, result_json, error_message,
              duration_ms, conversation_id, message_id, task_id, agent_id, created_at, executed_at
       FROM tool_executions
       WHERE message_id = ?
       ORDER BY created_at ASC`
    )
    .all(messageId) as ToolExecutionRow[];

  return rows.map(mapToolExecutionRow);
}

function preValidateToolArgs(toolName: string, args: Record<string, unknown>): void {
  if (toolName === 'create_workspace_note') {
    if (typeof args.path !== 'string' || typeof args.content !== 'string') {
      throw new ValidationError('create_workspace_note requires string "path" and "content" parameters.');
    }
    validateNoteFilePath(args.path);
  }
  if (toolName === 'save_workspace_image') {
    if (typeof args.path !== 'string' || typeof args.imageUrl !== 'string') {
      throw new ValidationError('save_workspace_image requires string "imageUrl" and "path" parameters.');
    }
    validateOmegaCdnImageUrl(args.imageUrl);
    validateImageFilePath(args.path);
  }
}

export async function runOrQueueTool(input: {
  toolName: string;
  args: Record<string, unknown>;
  conversationId?: string | null;
  messageId?: string | null;
  taskId?: string | null;
  agentId?: string;
}): Promise<ToolExecutionRecord> {
  const db = getDb();
  const settings = getSettings();
  const tool = toolRegistry.get(input.toolName);

  if (!tool) {
    throw new ValidationError(`Tool "${input.toolName}" is not registered.`);
  }

  if (!settings.tools.enabledTools.includes(input.toolName)) {
    throw new ValidationError(`Tool "${input.toolName}" is disabled in Settings.`);
  }

  const safeArgs =
    input.args && typeof input.args === 'object' && !Array.isArray(input.args) ? input.args : {};

  // Validate write parameters before queuing approval
  preValidateToolArgs(input.toolName, safeArgs);

  const requiresApproval =
    tool.definition.requiresApproval ||
    (tool.definition.category === 'workspace_write' && settings.tools.requireApprovalForWrites);

  const id = randomUUID();
  const createdAt = new Date().toISOString();
  const agentId = input.agentId ?? 'core';

  if (requiresApproval) {
    db.prepare(
      `INSERT INTO tool_executions
        (id, tool_name, input_json, status, requires_approval, result_json, error_message, duration_ms,
         conversation_id, message_id, task_id, agent_id, created_at, executed_at)
       VALUES (?, ?, ?, 'pending_approval', 1, NULL, NULL, NULL, ?, ?, ?, ?, ?, NULL)`
    ).run(
      id,
      input.toolName,
      JSON.stringify(safeArgs),
      input.conversationId ?? null,
      input.messageId ?? null,
      input.taskId ?? null,
      agentId,
      createdAt
    );

    recordActivity({
      eventType: 'tool_requested',
      title: `Approval requested for ${input.toolName}`,
      details: JSON.stringify(safeArgs),
      entityType: 'tool_execution',
      entityId: id,
      severity: 'warning',
    });

    return getToolExecutionById(id);
  }

  db.prepare(
    `INSERT INTO tool_executions
      (id, tool_name, input_json, status, requires_approval, result_json, error_message, duration_ms,
       conversation_id, message_id, task_id, agent_id, created_at, executed_at)
     VALUES (?, ?, ?, 'running', 0, NULL, NULL, NULL, ?, ?, ?, ?, ?, NULL)`
  ).run(
    id,
    input.toolName,
    JSON.stringify(safeArgs),
    input.conversationId ?? null,
    input.messageId ?? null,
    input.taskId ?? null,
    agentId,
    createdAt
  );

  return executeStoredToolRecord(id, safeArgs, tool.execute);
}

async function executeStoredToolRecord(
  id: string,
  args: Record<string, unknown>,
  executor: (args: Record<string, unknown>) => Promise<unknown>
): Promise<ToolExecutionRecord> {
  const db = getDb();
  const startedAt = performance.now();

  try {
    const result = await executor(args);
    const durationMs = Math.max(1, Math.round(performance.now() - startedAt));
    const executedAt = new Date().toISOString();

    db.prepare(
      `UPDATE tool_executions
       SET status = 'completed', result_json = ?, error_message = NULL, duration_ms = ?, executed_at = ?
       WHERE id = ?`
    ).run(JSON.stringify(result), durationMs, executedAt, id);

    const record = getToolExecutionById(id);
    recordActivity({
      eventType: 'tool_executed',
      title: `Executed ${record.toolName}`,
      details: `Completed in ${durationMs}ms`,
      entityType: 'tool_execution',
      entityId: id,
      severity: 'success',
    });
    return record;
  } catch (err) {
    const durationMs = Math.max(1, Math.round(performance.now() - startedAt));
    const executedAt = new Date().toISOString();
    const errorMessage = err instanceof Error ? err.message : 'Tool execution failed.';

    db.prepare(
      `UPDATE tool_executions
       SET status = 'failed', result_json = NULL, error_message = ?, duration_ms = ?, executed_at = ?
       WHERE id = ?`
    ).run(errorMessage, durationMs, executedAt, id);

    const record = getToolExecutionById(id);
    recordActivity({
      eventType: 'error',
      title: `Tool failed: ${record.toolName}`,
      details: errorMessage,
      entityType: 'tool_execution',
      entityId: id,
      severity: 'error',
    });
    return record;
  }
}

export async function approveToolExecution(id: string): Promise<ToolExecutionRecord> {
  const existing = getToolExecutionById(id);
  if (existing.status !== 'pending_approval') {
    throw new ValidationError(
      `Tool execution "${id}" is "${existing.status}" and cannot be approved.`
    );
  }

  const tool = toolRegistry.get(existing.toolName);
  if (!tool) {
    throw new ValidationError(`Tool "${existing.toolName}" is no longer registered.`);
  }

  const db = getDb();
  db.prepare(`UPDATE tool_executions SET status = 'running' WHERE id = ?`).run(id);

  recordActivity({
    eventType: 'tool_approved',
    title: `Approved ${existing.toolName}`,
    details: JSON.stringify(existing.input),
    entityType: 'tool_execution',
    entityId: id,
    severity: 'info',
  });

  return executeStoredToolRecord(id, existing.input, tool.execute);
}

export function rejectToolExecution(id: string, reason?: string): ToolExecutionRecord {
  const existing = getToolExecutionById(id);
  if (existing.status !== 'pending_approval') {
    throw new ValidationError(
      `Tool execution "${id}" is "${existing.status}" and cannot be rejected.`
    );
  }

  const db = getDb();
  const executedAt = new Date().toISOString();
  const message = reason?.trim() || 'Rejected by user.';

  db.prepare(
    `UPDATE tool_executions
     SET status = 'rejected', error_message = ?, executed_at = ?
     WHERE id = ?`
  ).run(message, executedAt, id);

  recordActivity({
    eventType: 'tool_rejected',
    title: `Rejected ${existing.toolName}`,
    details: message,
    entityType: 'tool_execution',
    entityId: id,
    severity: 'warning',
  });

  return getToolExecutionById(id);
}

export function listWorkspaceDirectory(): WorkspaceFileEntry[] {
  const entries: WorkspaceFileEntry[] = [];
  if (!fs.existsSync(WORKSPACE_ROOT)) return entries;

  const walk = (dir: string, depth = 0) => {
    if (depth > 5 || entries.length >= 250) return;
    for (const dirent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (dirent.name.startsWith('.')) continue;
      const abs = path.join(dir, dirent.name);
      const stat = fs.statSync(abs);
      const { relativePath } = resolveWorkspacePath(
        path.relative(WORKSPACE_ROOT, abs),
        false
      );
      if (dirent.isDirectory()) {
        entries.push({
          name: dirent.name,
          path: relativePath,
          type: 'directory',
          sizeBytes: 0,
          modifiedAt: stat.mtime.toISOString(),
        });
        walk(abs, depth + 1);
      } else if (dirent.isFile()) {
        entries.push({
          name: dirent.name,
          path: relativePath,
          type: 'file',
          sizeBytes: stat.size,
          modifiedAt: stat.mtime.toISOString(),
        });
      }
    }
  };

  walk(WORKSPACE_ROOT);
  return entries;
}
