import { randomUUID } from 'node:crypto';
import type { ProjectRecord, ProjectStatus } from '../../shared/types.ts';
import { getDb } from '../db/database.ts';
import { NotFoundError } from '../utils/errors.ts';
import { optionalString, requireEnum, requireNonEmptyString } from '../utils/validation.ts';
import { recordActivity } from './activityService.ts';

const VALID_STATUSES = ['active', 'planning', 'paused', 'completed', 'archived'] as const;

interface ProjectRow {
  id: string;
  name: string;
  description: string;
  status: ProjectStatus;
  notes: string;
  created_at: string;
  updated_at: string;
  task_count?: number;
  completed_task_count?: number;
  memory_count?: number;
}

function mapRow(row: ProjectRow): ProjectRecord {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    status: row.status,
    notes: row.notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    taskCount: row.task_count ?? 0,
    completedTaskCount: row.completed_task_count ?? 0,
    memoryCount: row.memory_count ?? 0,
  };
}

export function listProjects(limit = 100): ProjectRecord[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT
        p.id, p.name, p.description, p.status, p.notes, p.created_at, p.updated_at,
        (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id) AS task_count,
        (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND t.status = 'completed') AS completed_task_count,
        (SELECT COUNT(*) FROM memories m WHERE m.project_id = p.id) AS memory_count
       FROM projects p
       ORDER BY p.updated_at DESC
       LIMIT ?`
    )
    .all(limit) as ProjectRow[];

  return rows.map(mapRow);
}

export function getProjectById(id: string): ProjectRecord {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT
        p.id, p.name, p.description, p.status, p.notes, p.created_at, p.updated_at,
        (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id) AS task_count,
        (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND t.status = 'completed') AS completed_task_count,
        (SELECT COUNT(*) FROM memories m WHERE m.project_id = p.id) AS memory_count
       FROM projects p
       WHERE p.id = ?`
    )
    .get(id) as ProjectRow | undefined;

  if (!row) {
    throw new NotFoundError('Project not found.');
  }
  return mapRow(row);
}

export function createProject(input: {
  name: unknown;
  description?: unknown;
  status?: unknown;
  notes?: unknown;
}): ProjectRecord {
  const db = getDb();
  const name = requireNonEmptyString(input.name, 'name', 160);
  const description = optionalString(input.description, 'description', 4000) ?? '';
  const status =
    input.status !== undefined
      ? requireEnum(input.status, VALID_STATUSES, 'status')
      : 'active';
  const notes = optionalString(input.notes, 'notes', 20000) ?? '';

  const id = randomUUID();
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO projects (id, name, description, status, notes, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(id, name, description, status, notes, now, now);

  recordActivity({
    eventType: 'project_created',
    title: `Created project: ${name}`,
    details: `Status: ${status}`,
    entityType: 'project',
    entityId: id,
    severity: 'success',
  });

  return getProjectById(id);
}

export function updateProject(
  id: string,
  input: {
    name?: unknown;
    description?: unknown;
    status?: unknown;
    notes?: unknown;
  }
): ProjectRecord {
  const existing = getProjectById(id);
  const db = getDb();

  const name =
    input.name !== undefined ? requireNonEmptyString(input.name, 'name', 160) : existing.name;
  const description =
    input.description !== undefined
      ? optionalString(input.description, 'description', 4000) ?? ''
      : existing.description;
  const status =
    input.status !== undefined
      ? requireEnum(input.status, VALID_STATUSES, 'status')
      : existing.status;
  const notes =
    input.notes !== undefined
      ? optionalString(input.notes, 'notes', 20000) ?? ''
      : existing.notes;

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE projects
     SET name = ?, description = ?, status = ?, notes = ?, updated_at = ?
     WHERE id = ?`
  ).run(name, description, status, notes, now, id);

  recordActivity({
    eventType: 'project_updated',
    title: `Updated project: ${name}`,
    details: `Status: ${status}`,
    entityType: 'project',
    entityId: id,
    severity: 'info',
  });

  return getProjectById(id);
}

export function deleteProject(id: string): void {
  const existing = getProjectById(id);
  const db = getDb();
  db.prepare('DELETE FROM projects WHERE id = ?').run(id);

  recordActivity({
    eventType: 'project_deleted',
    title: `Deleted project: ${existing.name}`,
    details: null,
    entityType: 'project',
    entityId: id,
    severity: 'warning',
  });
}
