import { randomUUID } from 'node:crypto';
import type {
  AgentId,
  TaskHistoryEntry,
  TaskPriority,
  TaskRecord,
  TaskStatus,
} from '../../shared/types.ts';
import { getDb } from '../db/database.ts';
import { NotFoundError } from '../utils/errors.ts';
import { optionalString, requireEnum, requireNonEmptyString } from '../utils/validation.ts';
import { recordActivity } from './activityService.ts';

const VALID_PRIORITIES = ['low', 'medium', 'high', 'critical'] as const;
const VALID_STATUSES = [
  'pending',
  'planning',
  'running',
  'awaiting_approval',
  'completed',
  'failed',
] as const;
const VALID_AGENTS = ['core', 'research', 'coding', 'system'] as const;

interface TaskRow {
  id: string;
  title: string;
  description: string;
  priority: TaskPriority;
  status: TaskStatus;
  project_id: string | null;
  agent_id: AgentId;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

interface TaskHistoryRow {
  id: string;
  task_id: string;
  event_type: string;
  status: TaskStatus;
  summary: string;
  details: string | null;
  created_at: string;
}

function mapTask(row: TaskRow): TaskRecord {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    priority: row.priority,
    status: row.status,
    projectId: row.project_id,
    agentId: row.agent_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at,
  };
}

function mapHistory(row: TaskHistoryRow): TaskHistoryEntry {
  return {
    id: row.id,
    taskId: row.task_id,
    eventType: row.event_type,
    status: row.status,
    summary: row.summary,
    details: row.details,
    createdAt: row.created_at,
  };
}

export function addTaskHistory(input: {
  taskId: string;
  eventType: string;
  status: TaskStatus;
  summary: string;
  details?: string | null;
}): TaskHistoryEntry {
  const db = getDb();
  const id = randomUUID();
  const createdAt = new Date().toISOString();
  const details = input.details ?? null;

  db.prepare(
    `INSERT INTO task_history (id, task_id, event_type, status, summary, details, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(id, input.taskId, input.eventType, input.status, input.summary, details, createdAt);

  return {
    id,
    taskId: input.taskId,
    eventType: input.eventType,
    status: input.status,
    summary: input.summary,
    details,
    createdAt,
  };
}

export function listTasks(options?: {
  status?: string;
  priority?: string;
  projectId?: string;
}): TaskRecord[] {
  const db = getDb();
  const clauses: string[] = [];
  const params: unknown[] = [];

  if (options?.status && options.status !== 'all') {
    clauses.push('status = ?');
    params.push(options.status);
  }
  if (options?.priority && options.priority !== 'all') {
    clauses.push('priority = ?');
    params.push(options.priority);
  }
  if (options?.projectId && options.projectId !== 'all') {
    clauses.push('project_id = ?');
    params.push(options.projectId);
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db
    .prepare(
      `SELECT id, title, description, priority, status, project_id, agent_id, created_at, updated_at, completed_at
       FROM tasks
       ${whereSql}
       ORDER BY
         CASE status
           WHEN 'awaiting_approval' THEN 1
           WHEN 'running' THEN 2
           WHEN 'planning' THEN 3
           WHEN 'pending' THEN 4
           WHEN 'failed' THEN 5
           WHEN 'completed' THEN 6
           ELSE 7
         END,
         updated_at DESC`
    )
    .all(...params) as TaskRow[];

  return rows.map(mapTask);
}

export function getTaskById(id: string): TaskRecord {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT id, title, description, priority, status, project_id, agent_id, created_at, updated_at, completed_at
       FROM tasks WHERE id = ?`
    )
    .get(id) as TaskRow | undefined;

  if (!row) {
    throw new NotFoundError('Task not found.');
  }
  return mapTask(row);
}

export function getTaskHistory(taskId: string): TaskHistoryEntry[] {
  getTaskById(taskId);
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id, task_id, event_type, status, summary, details, created_at
       FROM task_history
       WHERE task_id = ?
       ORDER BY created_at DESC`
    )
    .all(taskId) as TaskHistoryRow[];

  return rows.map(mapHistory);
}

export function createTask(input: {
  title: unknown;
  description?: unknown;
  priority?: unknown;
  status?: unknown;
  projectId?: unknown;
  agentId?: unknown;
}): TaskRecord {
  const db = getDb();
  const title = requireNonEmptyString(input.title, 'title', 200);
  const description = optionalString(input.description, 'description', 8000) ?? '';
  const priority =
    input.priority !== undefined
      ? requireEnum(input.priority, VALID_PRIORITIES, 'priority')
      : 'medium';
  const status =
    input.status !== undefined
      ? requireEnum(input.status, VALID_STATUSES, 'status')
      : 'pending';
  const projectId = optionalString(input.projectId, 'projectId', 100);
  const agentId =
    input.agentId !== undefined
      ? requireEnum(input.agentId, VALID_AGENTS, 'agentId')
      : 'core';

  if (projectId) {
    const project = db.prepare('SELECT id FROM projects WHERE id = ?').get(projectId);
    if (!project) {
      throw new NotFoundError('Referenced project does not exist.');
    }
  }

  const id = randomUUID();
  const now = new Date().toISOString();
  const completedAt = status === 'completed' ? now : null;

  db.prepare(
    `INSERT INTO tasks (id, title, description, priority, status, project_id, agent_id, created_at, updated_at, completed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, title, description, priority, status, projectId, agentId, now, now, completedAt);

  addTaskHistory({
    taskId: id,
    eventType: 'created',
    status,
    summary: `Task created with priority "${priority}" and status "${status}".`,
    details: description || null,
  });

  recordActivity({
    eventType: 'task_created',
    title: `Created task: ${title}`,
    details: `Priority: ${priority} · Status: ${status}`,
    entityType: 'task',
    entityId: id,
    severity: 'success',
  });

  return getTaskById(id);
}

export function updateTask(
  id: string,
  input: {
    title?: unknown;
    description?: unknown;
    priority?: unknown;
    status?: unknown;
    projectId?: unknown;
    agentId?: unknown;
  }
): TaskRecord {
  const existing = getTaskById(id);
  const db = getDb();

  const title =
    input.title !== undefined ? requireNonEmptyString(input.title, 'title', 200) : existing.title;
  const description =
    input.description !== undefined
      ? optionalString(input.description, 'description', 8000) ?? ''
      : existing.description;
  const priority =
    input.priority !== undefined
      ? requireEnum(input.priority, VALID_PRIORITIES, 'priority')
      : existing.priority;
  const status =
    input.status !== undefined
      ? requireEnum(input.status, VALID_STATUSES, 'status')
      : existing.status;
  const projectId =
    input.projectId !== undefined
      ? optionalString(input.projectId, 'projectId', 100)
      : existing.projectId;
  const agentId =
    input.agentId !== undefined
      ? requireEnum(input.agentId, VALID_AGENTS, 'agentId')
      : existing.agentId;

  if (projectId) {
    const project = db.prepare('SELECT id FROM projects WHERE id = ?').get(projectId);
    if (!project) {
      throw new NotFoundError('Referenced project does not exist.');
    }
  }

  const now = new Date().toISOString();
  const completedAt =
    status === 'completed'
      ? existing.completedAt ?? now
      : null;

  db.prepare(
    `UPDATE tasks
     SET title = ?, description = ?, priority = ?, status = ?, project_id = ?, agent_id = ?, updated_at = ?, completed_at = ?
     WHERE id = ?`
  ).run(title, description, priority, status, projectId, agentId, now, completedAt, id);

  if (status !== existing.status || priority !== existing.priority || title !== existing.title) {
    addTaskHistory({
      taskId: id,
      eventType: 'updated',
      status,
      summary: `Status: ${existing.status} -> ${status} · Priority: ${priority}`,
      details: null,
    });
  }

  recordActivity({
    eventType: 'task_updated',
    title: `Updated task: ${title}`,
    details: `Status: ${status}`,
    entityType: 'task',
    entityId: id,
    severity: status === 'completed' ? 'success' : status === 'failed' ? 'error' : 'info',
  });

  return getTaskById(id);
}

export function deleteTask(id: string): void {
  const existing = getTaskById(id);
  const db = getDb();
  db.prepare('DELETE FROM tasks WHERE id = ?').run(id);

  recordActivity({
    eventType: 'task_deleted',
    title: `Deleted task: ${existing.title}`,
    details: null,
    entityType: 'task',
    entityId: id,
    severity: 'warning',
  });
}
