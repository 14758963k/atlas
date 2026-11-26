import { randomUUID } from 'node:crypto';
import type {
  AgentId,
  ChatMessage,
  Conversation,
  ConversationMode,
  FallbackEventRecord,
  MessageStatus,
  MessageTokenUsage,
} from '../../shared/types.ts';
import { getDb } from '../db/database.ts';
import { NotFoundError } from '../utils/errors.ts';
import { optionalString, requireEnum, requireNonEmptyString } from '../utils/validation.ts';
import { recordActivity } from './activityService.ts';
import { getSettings } from './settingsService.ts';
import { getToolExecutionsForMessage } from './toolExecutionService.ts';

const VALID_AGENTS = ['core', 'research', 'coding', 'system'] as const;
const VALID_ROUTING_MODES = ['auto', 'manual'] as const;

interface ConversationRow {
  id: string;
  title: string;
  agent_id: AgentId;
  project_id: string | null;
  routing_mode: 'auto' | 'manual';
  preferred_provider_id: string | null;
  preferred_model_id: string | null;
  preferred_key_id: string | null;
  created_at: string;
  updated_at: string;
  message_count?: number;
}

interface MessageRow {
  id: string;
  conversation_id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  agent_id: AgentId;
  status: MessageStatus;
  error_message: string | null;
  mode: ConversationMode;
  provider_id: string | null;
  model_id: string | null;
  key_label: string | null;
  latency_ms: number | null;
  token_usage_json: string | null;
  fallback_events_json: string | null;
  created_at: string;
}

function safeParseJson<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapConversation(row: ConversationRow): Conversation {
  return {
    id: row.id,
    title: row.title,
    agentId: row.agent_id,
    projectId: row.project_id,
    routingMode: row.routing_mode ?? 'auto',
    preferredProviderId: row.preferred_provider_id ?? null,
    preferredModelId: row.preferred_model_id ?? null,
    preferredKeyId: row.preferred_key_id ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    messageCount: row.message_count ?? 0,
  };
}

function mapMessage(row: MessageRow): ChatMessage {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    role: row.role,
    content: row.content,
    agentId: row.agent_id,
    status: row.status,
    errorMessage: row.error_message,
    toolExecutions: getToolExecutionsForMessage(row.id),
    mode: row.mode,
    providerId: row.provider_id ?? null,
    modelId: row.model_id ?? null,
    keyLabel: row.key_label ?? null,
    latencyMs: row.latency_ms ?? null,
    tokenUsage: safeParseJson<MessageTokenUsage | null>(row.token_usage_json, null),
    fallbackEvents: safeParseJson<FallbackEventRecord[]>(row.fallback_events_json, []),
    createdAt: row.created_at,
  };
}

export function listConversations(limit = 100): Conversation[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT
        c.id, c.title, c.agent_id, c.project_id, c.routing_mode,
        c.preferred_provider_id, c.preferred_model_id, c.preferred_key_id,
        c.created_at, c.updated_at,
        (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS message_count
       FROM conversations c
       ORDER BY c.updated_at DESC
       LIMIT ?`
    )
    .all(limit) as ConversationRow[];

  return rows.map(mapConversation);
}

export function getConversationById(id: string): Conversation {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT
        c.id, c.title, c.agent_id, c.project_id, c.routing_mode,
        c.preferred_provider_id, c.preferred_model_id, c.preferred_key_id,
        c.created_at, c.updated_at,
        (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS message_count
       FROM conversations c
       WHERE c.id = ?`
    )
    .get(id) as ConversationRow | undefined;

  if (!row) {
    throw new NotFoundError('Conversation not found.');
  }
  return mapConversation(row);
}

export function createConversation(input?: {
  title?: unknown;
  agentId?: unknown;
  projectId?: unknown;
  routingMode?: unknown;
  preferredProviderId?: unknown;
  preferredModelId?: unknown;
  preferredKeyId?: unknown;
}): Conversation {
  const db = getDb();
  const settings = getSettings();
  const title =
    input?.title !== undefined && typeof input.title === 'string' && input.title.trim().length > 0
      ? requireNonEmptyString(input.title, 'title', 160)
      : 'New conversation';

  const agentId =
    input?.agentId !== undefined
      ? requireEnum(input.agentId, VALID_AGENTS, 'agentId')
      : settings.agents.defaultAgentId;

  const projectId = optionalString(input?.projectId, 'projectId', 100);
  if (projectId) {
    const project = db.prepare('SELECT id FROM projects WHERE id = ?').get(projectId);
    if (!project) {
      throw new NotFoundError('Referenced project does not exist.');
    }
  }

  const routingMode =
    input?.routingMode !== undefined
      ? requireEnum(input.routingMode, VALID_ROUTING_MODES, 'routingMode')
      : 'auto';
  const preferredProviderId = optionalString(input?.preferredProviderId, 'preferredProviderId', 120);
  const preferredModelId = optionalString(input?.preferredModelId, 'preferredModelId', 200);
  const preferredKeyId = optionalString(input?.preferredKeyId, 'preferredKeyId', 120);

  const id = randomUUID();
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO conversations (
      id, title, agent_id, project_id, routing_mode,
      preferred_provider_id, preferred_model_id, preferred_key_id,
      created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    title,
    agentId,
    projectId,
    routingMode,
    preferredProviderId,
    preferredModelId,
    preferredKeyId,
    now,
    now
  );

  recordActivity({
    eventType: 'conversation_created',
    title: `Started conversation: ${title}`,
    details: `Agent: ${agentId}`,
    entityType: 'conversation',
    entityId: id,
    severity: 'info',
  });

  return getConversationById(id);
}

export function updateConversation(
  id: string,
  input: {
    title?: unknown;
    agentId?: unknown;
    projectId?: unknown;
    routingMode?: unknown;
    preferredProviderId?: unknown;
    preferredModelId?: unknown;
    preferredKeyId?: unknown;
  }
): Conversation {
  const existing = getConversationById(id);
  const db = getDb();

  const title =
    input.title !== undefined ? requireNonEmptyString(input.title, 'title', 160) : existing.title;
  const agentId =
    input.agentId !== undefined
      ? requireEnum(input.agentId, VALID_AGENTS, 'agentId')
      : existing.agentId;
  const projectId =
    input.projectId !== undefined
      ? optionalString(input.projectId, 'projectId', 100)
      : existing.projectId;
  const routingMode =
    input.routingMode !== undefined
      ? requireEnum(input.routingMode, VALID_ROUTING_MODES, 'routingMode')
      : existing.routingMode ?? 'auto';
  const preferredProviderId =
    input.preferredProviderId !== undefined
      ? optionalString(input.preferredProviderId, 'preferredProviderId', 120)
      : existing.preferredProviderId ?? null;
  const preferredModelId =
    input.preferredModelId !== undefined
      ? optionalString(input.preferredModelId, 'preferredModelId', 200)
      : existing.preferredModelId ?? null;
  const preferredKeyId =
    input.preferredKeyId !== undefined
      ? optionalString(input.preferredKeyId, 'preferredKeyId', 120)
      : existing.preferredKeyId ?? null;

  if (projectId) {
    const project = db.prepare('SELECT id FROM projects WHERE id = ?').get(projectId);
    if (!project) {
      throw new NotFoundError('Referenced project does not exist.');
    }
  }

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE conversations
     SET title = ?, agent_id = ?, project_id = ?, routing_mode = ?,
         preferred_provider_id = ?, preferred_model_id = ?, preferred_key_id = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    title,
    agentId,
    projectId,
    routingMode,
    preferredProviderId,
    preferredModelId,
    preferredKeyId,
    now,
    id
  );

  if (title !== existing.title) {
    recordActivity({
      eventType: 'conversation_renamed',
      title: `Renamed conversation to "${title}"`,
      details: null,
      entityType: 'conversation',
      entityId: id,
      severity: 'info',
    });
  }

  return getConversationById(id);
}

export function deleteConversation(id: string): void {
  const existing = getConversationById(id);
  const db = getDb();
  db.prepare('DELETE FROM conversations WHERE id = ?').run(id);

  recordActivity({
    eventType: 'conversation_deleted',
    title: `Deleted conversation: ${existing.title}`,
    details: null,
    entityType: 'conversation',
    entityId: id,
    severity: 'warning',
  });
}

export function listMessages(conversationId: string): ChatMessage[] {
  getConversationById(conversationId);
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id, conversation_id, role, content, agent_id, status, error_message, mode,
              provider_id, model_id, key_label, latency_ms, token_usage_json,
              fallback_events_json, created_at
       FROM messages
       WHERE conversation_id = ?
       ORDER BY created_at ASC`
    )
    .all(conversationId) as MessageRow[];

  return rows.map(mapMessage);
}

export function createMessageRecord(input: {
  id?: string;
  conversationId: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  agentId: AgentId;
  status: MessageStatus;
  errorMessage?: string | null;
  mode?: ConversationMode;
  providerId?: string | null;
  modelId?: string | null;
  keyLabel?: string | null;
  latencyMs?: number | null;
  tokenUsage?: MessageTokenUsage | null;
  fallbackEvents?: FallbackEventRecord[];
}): ChatMessage {
  const db = getDb();
  const id = input.id ?? randomUUID();
  const now = new Date().toISOString();
  const mode = input.mode ?? 'answer';

  db.prepare(
    `INSERT INTO messages (
      id, conversation_id, role, content, agent_id, status, error_message, mode,
      provider_id, model_id, key_label, latency_ms, token_usage_json,
      fallback_events_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    input.conversationId,
    input.role,
    input.content,
    input.agentId,
    input.status,
    input.errorMessage ?? null,
    mode,
    input.providerId ?? null,
    input.modelId ?? null,
    input.keyLabel ?? null,
    input.latencyMs ?? null,
    input.tokenUsage ? JSON.stringify(input.tokenUsage) : null,
    input.fallbackEvents ? JSON.stringify(input.fallbackEvents) : null,
    now
  );

  db.prepare(`UPDATE conversations SET updated_at = ? WHERE id = ?`).run(
    now,
    input.conversationId
  );

  const row = db
    .prepare(
      `SELECT id, conversation_id, role, content, agent_id, status, error_message, mode,
              provider_id, model_id, key_label, latency_ms, token_usage_json,
              fallback_events_json, created_at
       FROM messages WHERE id = ?`
    )
    .get(id) as MessageRow;

  return mapMessage(row);
}

export function updateMessageRecord(
  id: string,
  patch: {
    content?: string;
    status?: MessageStatus;
    errorMessage?: string | null;
    mode?: ConversationMode;
    providerId?: string | null;
    modelId?: string | null;
    keyLabel?: string | null;
    latencyMs?: number | null;
    tokenUsage?: MessageTokenUsage | null;
    fallbackEvents?: FallbackEventRecord[];
  }
): ChatMessage {
  const db = getDb();
  const current = db
    .prepare(
      `SELECT id, conversation_id, role, content, agent_id, status, error_message, mode,
              provider_id, model_id, key_label, latency_ms, token_usage_json,
              fallback_events_json, created_at
       FROM messages WHERE id = ?`
    )
    .get(id) as MessageRow | undefined;

  if (!current) {
    throw new NotFoundError('Message not found.');
  }

  const content = patch.content !== undefined ? patch.content : current.content;
  const status = patch.status !== undefined ? patch.status : current.status;
  const errorMessage =
    patch.errorMessage !== undefined ? patch.errorMessage : current.error_message;
  const mode = patch.mode !== undefined ? patch.mode : current.mode;
  const providerId = patch.providerId !== undefined ? patch.providerId : current.provider_id;
  const modelId = patch.modelId !== undefined ? patch.modelId : current.model_id;
  const keyLabel = patch.keyLabel !== undefined ? patch.keyLabel : current.key_label;
  const latencyMs = patch.latencyMs !== undefined ? patch.latencyMs : current.latency_ms;
  const tokenUsageJson =
    patch.tokenUsage !== undefined
      ? patch.tokenUsage
        ? JSON.stringify(patch.tokenUsage)
        : null
      : current.token_usage_json;
  const fallbackEventsJson =
    patch.fallbackEvents !== undefined
      ? JSON.stringify(patch.fallbackEvents)
      : current.fallback_events_json;

  db.prepare(
    `UPDATE messages
     SET content = ?, status = ?, error_message = ?, mode = ?,
         provider_id = ?, model_id = ?, key_label = ?, latency_ms = ?,
         token_usage_json = ?, fallback_events_json = ?
     WHERE id = ?`
  ).run(
    content,
    status,
    errorMessage,
    mode,
    providerId,
    modelId,
    keyLabel,
    latencyMs,
    tokenUsageJson,
    fallbackEventsJson,
    id
  );

  db.prepare(`UPDATE conversations SET updated_at = ? WHERE id = ?`).run(
    new Date().toISOString(),
    current.conversation_id
  );

  const updated = db
    .prepare(
      `SELECT id, conversation_id, role, content, agent_id, status, error_message, mode,
              provider_id, model_id, key_label, latency_ms, token_usage_json,
              fallback_events_json, created_at
       FROM messages WHERE id = ?`
    )
    .get(id) as MessageRow;

  return mapMessage(updated);
}

export function deleteMessageById(id: string): void {
  const db = getDb();
  db.prepare('DELETE FROM messages WHERE id = ?').run(id);
}
