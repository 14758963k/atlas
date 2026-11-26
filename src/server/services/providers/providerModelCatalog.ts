import type {
  FreeTierStatus,
  ModelPricingInfo,
  ModelRecord,
} from '../../../shared/types.ts';
import { getDb } from '../../db/database.ts';
import { NotFoundError } from '../../utils/errors.ts';
import { optionalString, requireEnum, requireNonEmptyString } from '../../utils/validation.ts';
import { ensureProvidersSeeded } from './providerRegistry.ts';
import type { DiscoveredModelPayload } from './providerTypes.ts';

interface ModelRow {
  id: string;
  provider_id: string;
  model_id: string;
  display_name: string;
  description: string | null;
  input_modalities_json: string;
  output_modalities_json: string;
  context_length: number | null;
  supports_streaming: number;
  supports_tool_calling: number;
  supports_vision: number;
  supports_image_generation: number;
  supports_structured_output: number;
  supports_embeddings: number;
  supports_reasoning: number;
  pricing_json: string | null;
  free_tier_status: FreeTierStatus;
  is_manual: number;
  discovered_at: string;
  verified_at: string | null;
}

const VALID_FREE_TIER = ['free', 'paid', 'freemium', 'unknown'] as const;

let modelsSeeded = false;

export function ensureInitialModelsSeeded(): void {
  if (modelsSeeded) return;
  ensureProvidersSeeded();
  const db = getDb();
  const now = new Date().toISOString();

  // Seed ONLY official Gemini models and verified OmegaTech endpoints
  // Never fabricate pricing or claim unverified providers have permanent free tiers
  const seedModels: Array<{ providerId: string } & DiscoveredModelPayload> = [
    {
      providerId: 'gemini',
      modelId: 'gemini-4-hydrogen',
      displayName: 'Gemini 4 Hydrogen',
      description: 'Default general-purpose Gemini 4 text and multimodal reasoning model.',
      inputModalities: ['text', 'image'],
      outputModalities: ['text'],
      contextLength: 1000000,
      supportsStreaming: true,
      supportsToolCalling: true,
      supportsVision: true,
      supportsImageGeneration: false,
      supportsStructuredOutput: true,
      supportsEmbeddings: false,
      supportsReasoning: true,
      pricing: null,
      freeTierStatus: 'freemium',
      verifiedAt: now,
    },
    {
      providerId: 'gemini',
      modelId: 'gemini-3.1-flash-lite',
      displayName: 'Gemini 3.1 Flash Lite',
      description: 'Low-latency Gemini model for fast text responses and lightweight tool calling.',
      inputModalities: ['text', 'image'],
      outputModalities: ['text'],
      contextLength: 1000000,
      supportsStreaming: true,
      supportsToolCalling: true,
      supportsVision: true,
      supportsImageGeneration: false,
      supportsStructuredOutput: true,
      supportsEmbeddings: false,
      supportsReasoning: false,
      pricing: null,
      freeTierStatus: 'freemium',
      verifiedAt: now,
    },
    {
      providerId: 'gemini',
      modelId: 'gemini-4-neon',
      displayName: 'Gemini 4 Neon',
      description: 'High-capability Gemini 4 reasoning & coding model (paid API key required).',
      inputModalities: ['text', 'image'],
      outputModalities: ['text'],
      contextLength: 1000000,
      supportsStreaming: true,
      supportsToolCalling: true,
      supportsVision: true,
      supportsImageGeneration: false,
      supportsStructuredOutput: true,
      supportsEmbeddings: false,
      supportsReasoning: true,
      pricing: null,
      freeTierStatus: 'paid',
      verifiedAt: now,
    },
    {
      providerId: 'gemini',
      modelId: 'gemini-4-carbon',
      displayName: 'Gemini 4 Carbon',
      description: 'Deep-reasoning Gemini 4 model for complex debugging and architecture (paid API key required).',
      inputModalities: ['text', 'image'],
      outputModalities: ['text'],
      contextLength: 1000000,
      supportsStreaming: true,
      supportsToolCalling: true,
      supportsVision: true,
      supportsImageGeneration: false,
      supportsStructuredOutput: true,
      supportsEmbeddings: false,
      supportsReasoning: true,
      pricing: null,
      freeTierStatus: 'paid',
      verifiedAt: now,
    },
    {
      providerId: 'omegatech',
      modelId: '/api/ai/Gpt-4-mini',
      displayName: 'OmegaTech GPT-4o-mini (/api/ai/Gpt-4-mini)',
      description: 'Public keyless OmegaTech GPT-4o-mini chat endpoint (verified HTTP 200 JSON response).',
      inputModalities: ['text', 'image_url'],
      outputModalities: ['text'],
      contextLength: null,
      supportsStreaming: false,
      supportsToolCalling: false,
      supportsVision: true,
      supportsImageGeneration: false,
      supportsStructuredOutput: false,
      supportsEmbeddings: false,
      supportsReasoning: false,
      pricing: null,
      freeTierStatus: 'free',
      verifiedAt: null,
    },
    {
      providerId: 'omegatech',
      modelId: '/api/ai/chatday',
      displayName: 'OmegaTech ChatDay (/api/ai/chatday)',
      description: 'Public keyless OmegaTech multi-model chat endpoint supporting systemPrompt and history.',
      inputModalities: ['text'],
      outputModalities: ['text'],
      contextLength: null,
      supportsStreaming: false,
      supportsToolCalling: false,
      supportsVision: false,
      supportsImageGeneration: false,
      supportsStructuredOutput: false,
      supportsEmbeddings: false,
      supportsReasoning: false,
      pricing: null,
      freeTierStatus: 'free',
      verifiedAt: null,
    },
    {
      providerId: 'omegatech',
      modelId: '/api/ai/Ai-gen-image',
      displayName: 'OmegaTech AI Image Generator (/api/ai/Ai-gen-image)',
      description: 'Public keyless OmegaTech image generation endpoint (flux_dev, aspect ratio control).',
      inputModalities: ['text'],
      outputModalities: ['image'],
      contextLength: null,
      supportsStreaming: false,
      supportsToolCalling: false,
      supportsVision: false,
      supportsImageGeneration: true,
      supportsStructuredOutput: false,
      supportsEmbeddings: false,
      supportsReasoning: false,
      pricing: null,
      freeTierStatus: 'free',
      verifiedAt: null,
    },
  ];

  const insert = db.prepare(`
    INSERT OR IGNORE INTO models (
      id, provider_id, model_id, display_name, description,
      input_modalities_json, output_modalities_json, context_length,
      supports_streaming, supports_tool_calling, supports_vision,
      supports_image_generation, supports_structured_output, supports_embeddings,
      supports_reasoning, pricing_json, free_tier_status, is_manual, discovered_at, verified_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
  `);

  const tx = db.transaction(() => {
    for (const m of seedModels) {
      insert.run(
        `${m.providerId}:${m.modelId}`,
        m.providerId,
        m.modelId,
        m.displayName,
        m.description,
        JSON.stringify(m.inputModalities),
        JSON.stringify(m.outputModalities),
        m.contextLength,
        m.supportsStreaming ? 1 : 0,
        m.supportsToolCalling ? 1 : 0,
        m.supportsVision ? 1 : 0,
        m.supportsImageGeneration ? 1 : 0,
        m.supportsStructuredOutput ? 1 : 0,
        m.supportsEmbeddings ? 1 : 0,
        m.supportsReasoning ? 1 : 0,
        m.pricing ? JSON.stringify(m.pricing) : null,
        m.freeTierStatus,
        now,
        m.verifiedAt
      );
    }
  });
  tx();
  modelsSeeded = true;
}

function safeParseJson<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapModelRow(row: ModelRow): ModelRecord {
  return {
    id: row.id,
    providerId: row.provider_id,
    modelId: row.model_id,
    displayName: row.display_name,
    description: row.description,
    inputModalities: safeParseJson<string[]>(row.input_modalities_json, ['text']),
    outputModalities: safeParseJson<string[]>(row.output_modalities_json, ['text']),
    contextLength: row.context_length,
    supportsStreaming: row.supports_streaming === 1,
    supportsToolCalling: row.supports_tool_calling === 1,
    supportsVision: row.supports_vision === 1,
    supportsImageGeneration: row.supports_image_generation === 1,
    supportsStructuredOutput: row.supports_structured_output === 1,
    supportsEmbeddings: row.supports_embeddings === 1,
    supportsReasoning: row.supports_reasoning === 1,
    pricing: safeParseJson<ModelPricingInfo | null>(row.pricing_json, null),
    freeTierStatus: row.free_tier_status,
    isManual: row.is_manual === 1,
    discoveredAt: row.discovered_at,
    verifiedAt: row.verified_at,
  };
}

export function listModels(options?: {
  providerId?: string;
  freeOnly?: boolean;
  capability?: string;
  search?: string;
}): ModelRecord[] {
  ensureInitialModelsSeeded();
  const db = getDb();
  const clauses: string[] = [];
  const params: unknown[] = [];

  if (options?.providerId && options.providerId !== 'all') {
    clauses.push('provider_id = ?');
    params.push(options.providerId);
  }
  if (options?.freeOnly) {
    clauses.push("free_tier_status = 'free'");
  }
  if (options?.capability === 'streaming') clauses.push('supports_streaming = 1');
  if (options?.capability === 'tool_calling') clauses.push('supports_tool_calling = 1');
  if (options?.capability === 'vision') clauses.push('supports_vision = 1');
  if (options?.capability === 'image_generation') clauses.push('supports_image_generation = 1');
  if (options?.capability === 'reasoning') clauses.push('supports_reasoning = 1');
  if (options?.capability === 'embeddings') clauses.push('supports_embeddings = 1');

  if (options?.search && options.search.trim().length > 0) {
    clauses.push('(model_id LIKE ? OR display_name LIKE ? OR description LIKE ?)');
    const pattern = `%${options.search.trim()}%`;
    params.push(pattern, pattern, pattern);
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db
    .prepare(
      `SELECT id, provider_id, model_id, display_name, description,
              input_modalities_json, output_modalities_json, context_length,
              supports_streaming, supports_tool_calling, supports_vision,
              supports_image_generation, supports_structured_output, supports_embeddings,
              supports_reasoning, pricing_json, free_tier_status, is_manual,
              discovered_at, verified_at
       FROM models
       ${whereSql}
       ORDER BY
         CASE free_tier_status WHEN 'free' THEN 1 WHEN 'freemium' THEN 2 WHEN 'unknown' THEN 3 ELSE 4 END,
         provider_id ASC,
         display_name ASC`
    )
    .all(...params) as ModelRow[];

  return rows.map(mapModelRow);
}

export function getModelRecord(providerId: string, modelId: string): ModelRecord | null {
  ensureInitialModelsSeeded();
  const db = getDb();
  const row = db
    .prepare(
      `SELECT id, provider_id, model_id, display_name, description,
              input_modalities_json, output_modalities_json, context_length,
              supports_streaming, supports_tool_calling, supports_vision,
              supports_image_generation, supports_structured_output, supports_embeddings,
              supports_reasoning, pricing_json, free_tier_status, is_manual,
              discovered_at, verified_at
       FROM models
       WHERE provider_id = ? AND model_id = ?`
    )
    .get(providerId, modelId) as ModelRow | undefined;

  return row ? mapModelRow(row) : null;
}

export function upsertDiscoveredModels(
  providerId: string,
  discovered: DiscoveredModelPayload[]
): number {
  ensureProvidersSeeded();
  const db = getDb();
  const now = new Date().toISOString();

  const upsert = db.prepare(`
    INSERT INTO models (
      id, provider_id, model_id, display_name, description,
      input_modalities_json, output_modalities_json, context_length,
      supports_streaming, supports_tool_calling, supports_vision,
      supports_image_generation, supports_structured_output, supports_embeddings,
      supports_reasoning, pricing_json, free_tier_status, is_manual, discovered_at, verified_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
    ON CONFLICT(provider_id, model_id) DO UPDATE SET
      display_name = excluded.display_name,
      description = COALESCE(excluded.description, models.description),
      input_modalities_json = excluded.input_modalities_json,
      output_modalities_json = excluded.output_modalities_json,
      context_length = COALESCE(excluded.context_length, models.context_length),
      supports_streaming = excluded.supports_streaming,
      supports_tool_calling = excluded.supports_tool_calling,
      supports_vision = excluded.supports_vision,
      supports_image_generation = excluded.supports_image_generation,
      supports_structured_output = excluded.supports_structured_output,
      supports_embeddings = excluded.supports_embeddings,
      supports_reasoning = excluded.supports_reasoning,
      pricing_json = COALESCE(excluded.pricing_json, models.pricing_json),
      free_tier_status = excluded.free_tier_status,
      verified_at = COALESCE(excluded.verified_at, models.verified_at)
  `);

  const tx = db.transaction(() => {
    for (const m of discovered) {
      upsert.run(
        `${providerId}:${m.modelId}`,
        providerId,
        m.modelId,
        m.displayName,
        m.description,
        JSON.stringify(m.inputModalities),
        JSON.stringify(m.outputModalities),
        m.contextLength,
        m.supportsStreaming ? 1 : 0,
        m.supportsToolCalling ? 1 : 0,
        m.supportsVision ? 1 : 0,
        m.supportsImageGeneration ? 1 : 0,
        m.supportsStructuredOutput ? 1 : 0,
        m.supportsEmbeddings ? 1 : 0,
        m.supportsReasoning ? 1 : 0,
        m.pricing ? JSON.stringify(m.pricing) : null,
        m.freeTierStatus,
        now,
        m.verifiedAt
      );
    }
  });
  tx();

  return discovered.length;
}

export function registerManualModel(input: {
  providerId: unknown;
  modelId: unknown;
  displayName?: unknown;
  description?: unknown;
  contextLength?: unknown;
  supportsStreaming?: unknown;
  supportsToolCalling?: unknown;
  supportsVision?: unknown;
  supportsImageGeneration?: unknown;
  supportsReasoning?: unknown;
  freeTierStatus?: unknown;
}): ModelRecord {
  ensureInitialModelsSeeded();
  const db = getDb();
  const providerId = requireNonEmptyString(input.providerId, 'providerId', 100);
  const prov = db.prepare('SELECT id FROM providers WHERE id = ?').get(providerId);
  if (!prov) {
    throw new NotFoundError(`Provider "${providerId}" not found.`);
  }

  const modelId = requireNonEmptyString(input.modelId, 'modelId', 200);
  const displayName =
    optionalString(input.displayName, 'displayName', 200) || modelId;
  const description = optionalString(input.description, 'description', 1000);
  const contextLength =
    typeof input.contextLength === 'number' && Number.isFinite(input.contextLength) && input.contextLength > 0
      ? Math.round(input.contextLength)
      : null;
  const freeTierStatus =
    input.freeTierStatus !== undefined
      ? requireEnum(input.freeTierStatus, VALID_FREE_TIER, 'freeTierStatus')
      : 'unknown';

  const supportsStreaming = input.supportsStreaming !== false;
  const supportsToolCalling = input.supportsToolCalling === true;
  const supportsVision = input.supportsVision === true;
  const supportsImageGeneration = input.supportsImageGeneration === true;
  const supportsReasoning = input.supportsReasoning === true;
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO models (
      id, provider_id, model_id, display_name, description,
      input_modalities_json, output_modalities_json, context_length,
      supports_streaming, supports_tool_calling, supports_vision,
      supports_image_generation, supports_structured_output, supports_embeddings,
      supports_reasoning, pricing_json, free_tier_status, is_manual, discovered_at, verified_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, NULL, ?, 1, ?, NULL)
    ON CONFLICT(provider_id, model_id) DO UPDATE SET
      display_name = excluded.display_name,
      description = excluded.description,
      context_length = excluded.context_length,
      supports_streaming = excluded.supports_streaming,
      supports_tool_calling = excluded.supports_tool_calling,
      supports_vision = excluded.supports_vision,
      supports_image_generation = excluded.supports_image_generation,
      supports_reasoning = excluded.supports_reasoning,
      free_tier_status = excluded.free_tier_status,
      is_manual = 1
  `).run(
    `${providerId}:${modelId}`,
    providerId,
    modelId,
    displayName,
    description,
    JSON.stringify(supportsVision ? ['text', 'image'] : ['text']),
    JSON.stringify(supportsImageGeneration ? ['image'] : ['text']),
    contextLength,
    supportsStreaming ? 1 : 0,
    supportsToolCalling ? 1 : 0,
    supportsVision ? 1 : 0,
    supportsImageGeneration ? 1 : 0,
    supportsReasoning ? 1 : 0,
    freeTierStatus,
    now
  );

  return getModelRecord(providerId, modelId)!;
}
