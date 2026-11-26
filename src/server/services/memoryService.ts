import { randomUUID } from 'node:crypto';
import type { MemoryCategory, MemoryRecord } from '../../shared/types.ts';
import { getDb } from '../db/database.ts';
import { NotFoundError } from '../utils/errors.ts';
import { optionalString, requireEnum, requireNonEmptyString } from '../utils/validation.ts';
import { recordActivity } from './activityService.ts';

const VALID_CATEGORIES = [
  'preference',
  'project',
  'fact',
  'instruction',
  'summary',
] as const;

interface MemoryRow {
  id: string;
  category: MemoryCategory;
  title: string;
  content: string;
  project_id: string | null;
  source_conversation_id: string | null;
  created_at: string;
  updated_at: string;
}

function mapRow(row: MemoryRow): MemoryRecord {
  return {
    id: row.id,
    category: row.category,
    title: row.title,
    content: row.content,
    projectId: row.project_id,
    sourceConversationId: row.source_conversation_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listMemories(options?: {
  category?: string;
  projectId?: string;
  search?: string;
}): MemoryRecord[] {
  const db = getDb();
  const clauses: string[] = [];
  const params: unknown[] = [];

  if (options?.category && options.category !== 'all') {
    clauses.push('category = ?');
    params.push(options.category);
  }
  if (options?.projectId && options.projectId !== 'all') {
    clauses.push('project_id = ?');
    params.push(options.projectId);
  }
  if (options?.search && options.search.trim().length > 0) {
    clauses.push('(title LIKE ? OR content LIKE ?)');
    const pattern = `%${options.search.trim()}%`;
    params.push(pattern, pattern);
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db
    .prepare(
      `SELECT id, category, title, content, project_id, source_conversation_id, created_at, updated_at
       FROM memories
       ${whereSql}
       ORDER BY updated_at DESC`
    )
    .all(...params) as MemoryRow[];

  return rows.map(mapRow);
}

export function getMemoryById(id: string): MemoryRecord {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT id, category, title, content, project_id, source_conversation_id, created_at, updated_at
       FROM memories WHERE id = ?`
    )
    .get(id) as MemoryRow | undefined;

  if (!row) {
    throw new NotFoundError('Memory entry not found.');
  }
  return mapRow(row);
}

export function createMemory(input: {
  category: unknown;
  title: unknown;
  content: unknown;
  projectId?: unknown;
  sourceConversationId?: unknown;
}): MemoryRecord {
  const db = getDb();
  const category = requireEnum(input.category, VALID_CATEGORIES, 'category');
  const title = requireNonEmptyString(input.title, 'title', 200);
  const content = requireNonEmptyString(input.content, 'content', 10000);
  const projectId = optionalString(input.projectId, 'projectId', 100);
  const sourceConversationId = optionalString(
    input.sourceConversationId,
    'sourceConversationId',
    100
  );

  if (projectId) {
    const project = db.prepare('SELECT id FROM projects WHERE id = ?').get(projectId);
    if (!project) {
      throw new NotFoundError('Referenced project does not exist.');
    }
  }

  if (sourceConversationId) {
    const convo = db
      .prepare('SELECT id FROM conversations WHERE id = ?')
      .get(sourceConversationId);
    if (!convo) {
      throw new NotFoundError('Referenced source conversation does not exist.');
    }
  }

  const id = randomUUID();
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO memories (id, category, title, content, project_id, source_conversation_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, category, title, content, projectId, sourceConversationId, now, now);

  const created = getMemoryById(id);

  recordActivity({
    eventType: 'memory_created',
    title: `Saved memory: ${title}`,
    details: `Category: ${category}`,
    entityType: 'memory',
    entityId: id,
    severity: 'success',
  });

  return created;
}

export function updateMemory(
  id: string,
  input: {
    category?: unknown;
    title?: unknown;
    content?: unknown;
    projectId?: unknown;
  }
): MemoryRecord {
  const existing = getMemoryById(id);
  const db = getDb();

  const category =
    input.category !== undefined
      ? requireEnum(input.category, VALID_CATEGORIES, 'category')
      : existing.category;
  const title =
    input.title !== undefined ? requireNonEmptyString(input.title, 'title', 200) : existing.title;
  const content =
    input.content !== undefined
      ? requireNonEmptyString(input.content, 'content', 10000)
      : existing.content;
  const projectId =
    input.projectId !== undefined
      ? optionalString(input.projectId, 'projectId', 100)
      : existing.projectId;

  if (projectId) {
    const project = db.prepare('SELECT id FROM projects WHERE id = ?').get(projectId);
    if (!project) {
      throw new NotFoundError('Referenced project does not exist.');
    }
  }

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE memories
     SET category = ?, title = ?, content = ?, project_id = ?, updated_at = ?
     WHERE id = ?`
  ).run(category, title, content, projectId, now, id);

  recordActivity({
    eventType: 'memory_updated',
    title: `Updated memory: ${title}`,
    details: `Category: ${category}`,
    entityType: 'memory',
    entityId: id,
    severity: 'info',
  });

  return getMemoryById(id);
}

export function deleteMemory(id: string): void {
  const existing = getMemoryById(id);
  const db = getDb();
  db.prepare('DELETE FROM memories WHERE id = ?').run(id);

  recordActivity({
    eventType: 'memory_deleted',
    title: `Deleted memory: ${existing.title}`,
    details: `Category: ${existing.category}`,
    entityType: 'memory',
    entityId: id,
    severity: 'warning',
  });
}
