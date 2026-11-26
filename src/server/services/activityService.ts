import { randomUUID } from 'node:crypto';
import type {
  ActivityEventType,
  ActivityLogEntry,
  ActivitySeverity,
} from '../../shared/types.ts';
import { getDb } from '../db/database.ts';

interface ActivityRow {
  id: string;
  event_type: ActivityEventType;
  title: string;
  details: string | null;
  entity_type: string | null;
  entity_id: string | null;
  severity: ActivitySeverity;
  created_at: string;
}

function mapRow(row: ActivityRow): ActivityLogEntry {
  return {
    id: row.id,
    eventType: row.event_type,
    title: row.title,
    details: row.details,
    entityType: row.entity_type,
    entityId: row.entity_id,
    severity: row.severity,
    createdAt: row.created_at,
  };
}

export function recordActivity(input: {
  eventType: ActivityEventType;
  title: string;
  details?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  severity?: ActivitySeverity;
}): ActivityLogEntry {
  const db = getDb();
  const id = randomUUID();
  const createdAt = new Date().toISOString();
  const severity = input.severity ?? 'info';
  const details = input.details ?? null;
  const entityType = input.entityType ?? null;
  const entityId = input.entityId ?? null;

  db.prepare(
    `INSERT INTO activity_log (id, event_type, title, details, entity_type, entity_id, severity, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, input.eventType, input.title, details, entityType, entityId, severity, createdAt);

  return {
    id,
    eventType: input.eventType,
    title: input.title,
    details,
    entityType,
    entityId,
    severity,
    createdAt,
  };
}

export function listActivity(options?: {
  limit?: number;
  eventType?: string;
  severity?: string;
  search?: string;
}): ActivityLogEntry[] {
  const db = getDb();
  const clauses: string[] = [];
  const params: unknown[] = [];

  if (options?.eventType && options.eventType !== 'all') {
    clauses.push('event_type = ?');
    params.push(options.eventType);
  }
  if (options?.severity && options.severity !== 'all') {
    clauses.push('severity = ?');
    params.push(options.severity);
  }
  if (options?.search && options.search.trim().length > 0) {
    clauses.push('(title LIKE ? OR details LIKE ?)');
    const pattern = `%${options.search.trim()}%`;
    params.push(pattern, pattern);
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const limit = Math.min(Math.max(options?.limit ?? 100, 1), 500);
  params.push(limit);

  const rows = db
    .prepare(
      `SELECT id, event_type, title, details, entity_type, entity_id, severity, created_at
       FROM activity_log
       ${whereSql}
       ORDER BY created_at DESC
       LIMIT ?`
    )
    .all(...params) as ActivityRow[];

  return rows.map(mapRow);
}
