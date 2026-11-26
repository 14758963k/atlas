import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import type { AtlasSettings } from '../../shared/types.ts';
import { WORKSPACE_ROOT } from '../utils/validation.ts';
import { runMigrations } from './migrations.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_PATH = process.env.ATLAS_DB_PATH
  ? path.resolve(process.env.ATLAS_DB_PATH)
  : path.join(DATA_DIR, 'atlas.db');

export const DEFAULT_SYSTEM_INSTRUCTION = [
  'You are ATLAS, a capable, cautious, and methodical AI agent operating inside a structured personal workspace.',
  'Always distinguish clearly between:',
  '1. Answering questions directly from verified knowledge or inspected workspace data.',
  '2. Planning tasks with concrete, ordered steps.',
  '3. Requesting tool execution when external or workspace inspection/modification is needed.',
  '4. Reporting completed operations strictly based on verified backend tool results.',
  'Never fabricate tool outputs, file contents, or execution results. Never claim an operation succeeded unless the backend tool response explicitly confirms success.',
  'When a write operation requires user approval, state clearly that approval is pending and do not pretend the write has already happened.',
  'If asked to access native Windows OS features, processes, or arbitrary local drives, explain truthfully that the Windows Local Agent Bridge is currently disconnected.',
].join('\n');

export const DEFAULT_SETTINGS: AtlasSettings = {
  appearance: {
    density: 'comfortable',
    showOperationMode: true,
    codeLineNumbers: true,
  },
  ai: {
    model: 'gemini-4-hydrogen',
    thinkingLevel: 'HIGH',
    systemInstruction: DEFAULT_SYSTEM_INSTRUCTION,
    streamResponses: true,
    includeMemoryContext: true,
  },
  agents: {
    defaultAgentId: 'core',
  },
  tools: {
    requireApprovalForWrites: true,
    enabledTools: [
      'get_current_time',
      'calculator',
      'create_workspace_note',
      'list_workspace_files',
      'read_workspace_file',
      'search_workspace_files',
      'save_workspace_image',
    ],
  },
  profile: {
    name: 'Operator',
    role: 'Workspace Owner',
    timezone: 'UTC',
  },
  localAgent: {
    endpointUrl: 'ws://127.0.0.1:47800/bridge',
    protocolVersion: '0.1.0-draft',
    autoReconnect: false,
  },
};

let dbInstance: Database.Database | null = null;

export function getDb(): Database.Database {
  if (dbInstance) {
    return dbInstance;
  }

  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  fs.mkdirSync(WORKSPACE_ROOT, { recursive: true });

  const readmePath = path.join(WORKSPACE_ROOT, 'README.md');
  if (!fs.existsSync(readmePath)) {
    fs.writeFileSync(
      readmePath,
      [
        '# ATLAS Application Workspace',
        '',
        'This directory is the confined sandbox used by ATLAS workspace tools:',
        '- `list_workspace_files`',
        '- `read_workspace_file`',
        '- `search_workspace_files`',
        '- `create_workspace_note` (requires explicit user approval)',
        '',
        'All paths are validated server-side to prevent directory traversal outside this folder.',
        '',
      ].join('\n'),
      'utf8'
    );
  }

  const db = new Database(DB_PATH);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      agent_id TEXT NOT NULL DEFAULT 'core',
      project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      role TEXT NOT NULL,
      content TEXT NOT NULL DEFAULT '',
      agent_id TEXT NOT NULL DEFAULT 'core',
      status TEXT NOT NULL DEFAULT 'complete',
      error_message TEXT,
      mode TEXT NOT NULL DEFAULT 'answer',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      priority TEXT NOT NULL DEFAULT 'medium',
      status TEXT NOT NULL DEFAULT 'pending',
      project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
      agent_id TEXT NOT NULL DEFAULT 'core',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      completed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS task_history (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      event_type TEXT NOT NULL,
      status TEXT NOT NULL,
      summary TEXT NOT NULL,
      details TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS memories (
      id TEXT PRIMARY KEY,
      category TEXT NOT NULL,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
      source_conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tool_executions (
      id TEXT PRIMARY KEY,
      tool_name TEXT NOT NULL,
      input_json TEXT NOT NULL,
      status TEXT NOT NULL,
      requires_approval INTEGER NOT NULL DEFAULT 0,
      result_json TEXT,
      error_message TEXT,
      duration_ms INTEGER,
      conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
      message_id TEXT REFERENCES messages(id) ON DELETE SET NULL,
      task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
      agent_id TEXT NOT NULL DEFAULT 'core',
      created_at TEXT NOT NULL,
      executed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS activity_log (
      id TEXT PRIMARY KEY,
      event_type TEXT NOT NULL,
      title TEXT NOT NULL,
      details TEXT,
      entity_type TEXT,
      entity_id TEXT,
      severity TEXT NOT NULL DEFAULT 'info',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status, updated_at);
    CREATE INDEX IF NOT EXISTS idx_memories_category ON memories(category, updated_at);
    CREATE INDEX IF NOT EXISTS idx_tool_executions_created ON tool_executions(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_tool_executions_message ON tool_executions(message_id);
    CREATE INDEX IF NOT EXISTS idx_activity_created ON activity_log(created_at DESC);
  `);

  const now = new Date().toISOString();
  const insertSetting = db.prepare(
    'INSERT OR IGNORE INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)'
  );

  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    insertSetting.run(key, JSON.stringify(value), now);
  }

  runMigrations(db);

  dbInstance = db;
  return db;
}

export function checkDatabaseHealth(): { ok: boolean; label: string } {
  try {
    const db = getDb();
    const row = db.prepare('SELECT 1 as ok').get() as { ok: number } | undefined;
    return row?.ok === 1
      ? { ok: true, label: 'SQLite connected (WAL)' }
      : { ok: false, label: 'SQLite query failed' };
  } catch (err) {
    return { ok: false, label: err instanceof Error ? err.message : 'Database error' };
  }
}
