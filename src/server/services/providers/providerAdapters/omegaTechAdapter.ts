import { randomUUID } from 'node:crypto';
import type {
  OmegaEndpointParam,
  OmegaEndpointRecord,
  OmegaEndpointTestResult,
  OmegaImageGenerationResult,
  ProviderDefinition,
} from '../../../../shared/types.ts';
import { getDb } from '../../../db/database.ts';
import { ValidationError } from '../../../utils/errors.ts';
import { requireEnum, requireNonEmptyString } from '../../../utils/validation.ts';
import { recordActivity } from '../../activityService.ts';
import { upsertDiscoveredModels } from '../providerModelCatalog.ts';
import {
  ProviderRequestError,
  type DiscoveredModelPayload,
  type NormalizedChatRequest,
  type NormalizedChatResponse,
  type NormalizedStreamHandlers,
  type ProviderAdapter,
  type ProviderTestResult,
  type ResolvedCredential,
} from '../providerTypes.ts';
import { fetchWithTimeout } from './openAICompatibleAdapter.ts';

export const OMEGATECH_BASE_URL = 'https://api.omegatech.app';
export const OMEGATECH_IMAGE_RATIOS = ['1:1', '16:9', '9:16', '4:3', '3:4'] as const;

interface OmegaOpenApiSpec {
  statusCode?: number;
  title?: string;
  description?: string;
  version?: string;
  baseURL?: string;
  totalCount?: number;
  totalEndpoints?: number;
  endpoints?: Array<{
    route: string;
    name?: string;
    description?: string;
    methods?: string[];
    category?: string;
    paramsSchema?: Record<
      string,
      {
        type?: string;
        required?: boolean;
        default?: unknown;
        enum?: string[];
        description?: string;
      }
    >;
    isMaintenance?: boolean;
  }>;
}

interface OmegaCatalogRow {
  route: string;
  name: string;
  description: string;
  category: string;
  methods_json: string;
  params_schema_json: string;
  requires_auth: number;
  capability_type: OmegaEndpointRecord['capabilityType'];
  is_maintenance: number;
  last_tested_at: string | null;
  last_http_status: number | null;
  last_latency_ms: number | null;
  last_response_type: string | null;
  health_status: OmegaEndpointRecord['healthStatus'];
  discovered_at: string;
}

interface OmegaTestRow {
  id: string;
  route: string;
  method: string;
  request_params_json: string | null;
  http_status: number | null;
  response_type: string | null;
  success: number;
  latency_ms: number;
  response_preview: string;
  error_message: string | null;
  tested_at: string;
}

// Rate limiter / concurrency guard for public OmegaTech endpoints
// Max 2 concurrent requests, minimum 500ms pacing between dispatches
class OmegaRateQueue {
  private active = 0;
  private lastDispatchMs = 0;
  private queue: Array<() => void> = [];

  async run<T>(fn: () => Promise<T>): Promise<T> {
    await this.acquire();
    try {
      return await fn();
    } finally {
      this.active--;
      const next = this.queue.shift();
      if (next) next();
    }
  }

  private async acquire(): Promise<void> {
    if (this.active >= 2) {
      await new Promise<void>((resolve) => {
        this.queue.push(resolve);
      });
    }
    this.active++;
    const elapsed = Date.now() - this.lastDispatchMs;
    if (elapsed < 500) {
      await new Promise((r) => setTimeout(r, 500 - elapsed));
    }
    this.lastDispatchMs = Date.now();
  }
}

const omegaQueue = new OmegaRateQueue();

async function omegaFetch(
  url: string,
  init: RequestInit,
  timeoutMs = 20000,
  signal?: AbortSignal
): Promise<Response> {
  let attempt = 0;
  while (true) {
    const res = await omegaQueue.run(() => fetchWithTimeout(url, init, timeoutMs, signal));
    if (res.status === 429 && attempt < 2) {
      attempt++;
      await new Promise((r) => setTimeout(r, 1200 * attempt));
      continue;
    }
    return res;
  }
}

function classifyOmegaCapability(
  route: string,
  category: string,
  description: string
): OmegaEndpointRecord['capabilityType'] {
  const combined = `${route} ${category} ${description}`.toLowerCase();
  if (
    combined.includes('gen-image') ||
    combined.includes('image-gen') ||
    combined.includes('txt2img') ||
    combined.includes('img2img') ||
    combined.includes('image generation')
  ) {
    return 'image_generation';
  }
  if (
    route.startsWith('/api/ai/') ||
    combined.includes('chat') ||
    combined.includes('gpt') ||
    combined.includes('claude') ||
    combined.includes('gemini') ||
    combined.includes('llama')
  ) {
    return 'chat';
  }
  if (
    combined.includes('downloader') ||
    combined.includes('tiktok') ||
    combined.includes('youtube') ||
    combined.includes('spotify') ||
    combined.includes('audio') ||
    combined.includes('video')
  ) {
    return 'media';
  }
  if (combined.includes('search') || combined.includes('wiki') || combined.includes('news')) {
    return 'search';
  }
  return 'utility';
}

function getOmegaEndpointSchemaDetails(
  route: string,
  params: OmegaEndpointParam[]
): {
  verifiedRequestExample: Record<string, unknown>;
  responseSchemaSummary: string;
} {
  const lower = route.toLowerCase();
  if (lower === '/api/ai/gpt-4-mini' && route === '/api/ai/Gpt-4-mini') {
    return {
      verifiedRequestExample: {
        message: 'Reply with OK.',
        model: 'gpt-4o-mini',
      },
      responseSchemaSummary:
        'JSON { success: boolean, model?: string, answer?: string, reply?: string, result?: string }',
    };
  }
  if (lower === '/api/ai/chatday') {
    return {
      verifiedRequestExample: {
        action: 'chat',
        model: 'openai/gpt-4o-mini',
        message: 'Reply with OK.',
        systemPrompt: 'You are a concise assistant.',
        history: [],
      },
      responseSchemaSummary:
        'JSON { success: boolean, data: { reply: string (SSE text-delta frames) } }',
    };
  }
  if (route === '/api/ai/gpt-4o-mini') {
    return {
      verifiedRequestExample: {
        message: 'Reply with OK.',
        prompt: 'Reply with OK.',
      },
      responseSchemaSummary:
        'JSON { success: boolean, error?: string, data?: unknown } (verified upstream status recorded honestly)',
    };
  }
  if (lower === '/api/ai/ai-gen-image') {
    return {
      verifiedRequestExample: {
        prompt: 'Minimalist dark geometric architecture wireframe, crisp lighting',
        ratio: '1:1',
      },
      responseSchemaSummary:
        'JSON { success: boolean, data: { prompt, ratio, model, imageUrl (cdn.omegatech.app), shareUrl, bytes, cdnExpiresAt } }',
    };
  }

  const example: Record<string, unknown> = {};
  for (const p of params) {
    if (p.defaultValue !== undefined) {
      example[p.name] = p.defaultValue;
    } else if (p.enumValues && p.enumValues.length > 0) {
      example[p.name] = p.enumValues[0];
    } else if (p.required) {
      example[p.name] = p.name.toLowerCase().includes('message') || p.name.toLowerCase().includes('prompt')
        ? 'Hello'
        : `<${p.type}>`;
    }
  }
  return {
    verifiedRequestExample: example,
    responseSchemaSummary: 'JSON response payload returned by OmegaTech OpenAPI endpoint',
  };
}

function mapOmegaCatalogRow(row: OmegaCatalogRow): OmegaEndpointRecord {
  let methods: string[] = ['GET'];
  let params: OmegaEndpointParam[] = [];
  try {
    methods = JSON.parse(row.methods_json) as string[];
  } catch {
    methods = ['GET'];
  }
  try {
    params = JSON.parse(row.params_schema_json) as OmegaEndpointParam[];
  } catch {
    params = [];
  }

  const schemaDetails = getOmegaEndpointSchemaDetails(row.route, params);

  return {
    route: row.route,
    name: row.name,
    description: row.description,
    category: row.category,
    methods,
    params,
    requiresAuth: row.requires_auth === 1,
    capabilityType: row.capability_type,
    isMaintenance: row.is_maintenance === 1,
    lastTestedAt: row.last_tested_at,
    lastHttpStatus: row.last_http_status,
    lastLatencyMs: row.last_latency_ms,
    lastResponseType: row.last_response_type ?? null,
    healthStatus: row.health_status,
    discoveredAt: row.discovered_at,
    verifiedRequestExample: schemaDetails.verifiedRequestExample,
    responseSchemaSummary: schemaDetails.responseSchemaSummary,
  };
}

export function listOmegaCatalog(options?: {
  category?: string;
  capabilityType?: string;
  search?: string;
  limit?: number;
}): OmegaEndpointRecord[] {
  const db = getDb();
  const clauses: string[] = [];
  const params: unknown[] = [];

  if (options?.category && options.category !== 'all') {
    clauses.push('category = ?');
    params.push(options.category);
  }
  if (options?.capabilityType && options.capabilityType !== 'all') {
    clauses.push('capability_type = ?');
    params.push(options.capabilityType);
  }
  if (options?.search && options.search.trim().length > 0) {
    clauses.push('(route LIKE ? OR name LIKE ? OR description LIKE ?)');
    const pattern = `%${options.search.trim()}%`;
    params.push(pattern, pattern, pattern);
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const limit = Math.min(Math.max(options?.limit ?? 300, 1), 500);
  params.push(limit);

  const rows = db
    .prepare(
      `SELECT route, name, description, category, methods_json, params_schema_json,
              requires_auth, capability_type, is_maintenance, last_tested_at,
              last_http_status, last_latency_ms, last_response_type, health_status, discovered_at
       FROM omega_endpoint_catalog
       ${whereSql}
       ORDER BY
         CASE health_status WHEN 'operational' THEN 1 WHEN 'degraded' THEN 2 WHEN 'untested' THEN 3 ELSE 4 END,
         CASE capability_type WHEN 'chat' THEN 1 WHEN 'image_generation' THEN 2 ELSE 3 END,
         route ASC
       LIMIT ?`
    )
    .all(...params) as OmegaCatalogRow[];

  return rows.map(mapOmegaCatalogRow);
}

export function listOmegaTestHistory(route?: string, limit = 50): OmegaEndpointTestResult[] {
  const db = getDb();
  const safeLimit = Math.min(Math.max(limit, 1), 200);
  const rows = (
    route
      ? db
          .prepare(
            `SELECT id, route, method, request_params_json, http_status, response_type, success,
                    latency_ms, response_preview, error_message, tested_at
             FROM omega_endpoint_tests
             WHERE route = ?
             ORDER BY tested_at DESC
             LIMIT ?`
          )
          .all(route, safeLimit)
      : db
          .prepare(
            `SELECT id, route, method, request_params_json, http_status, response_type, success,
                    latency_ms, response_preview, error_message, tested_at
             FROM omega_endpoint_tests
             ORDER BY tested_at DESC
             LIMIT ?`
          )
          .all(safeLimit)
  ) as OmegaTestRow[];

  return rows.map((r) => {
    let parsedParams: Record<string, unknown> = {};
    if (r.request_params_json) {
      try {
        parsedParams = JSON.parse(r.request_params_json) as Record<string, unknown>;
      } catch {
        parsedParams = {};
      }
    }
    return {
      id: r.id,
      route: r.route,
      method: r.method,
      requestParams: parsedParams,
      httpStatus: r.http_status,
      responseType: r.response_type ?? null,
      success: r.success === 1,
      latencyMs: r.latency_ms,
      responsePreview: r.response_preview,
      errorMessage: r.error_message,
      testedAt: r.tested_at,
    };
  });
}

export async function discoverOmegaCatalog(
  baseUrl = OMEGATECH_BASE_URL
): Promise<{
  totalDiscovered: number;
  endpoints: OmegaEndpointRecord[];
}> {
  const specUrl = `${baseUrl.replace(/\/+$/, '')}/openapi.json`;
  const res = await omegaFetch(specUrl, { method: 'GET' }, 20000);
  const raw = await res.text();
  if (!res.ok) {
    throw new ProviderRequestError(
      `Failed to fetch OmegaTech OpenAPI specification (HTTP ${res.status}).`,
      { httpStatus: res.status, code: 'OMEGATECH_DISCOVERY_FAILED', retryable: res.status >= 500 }
    );
  }

  let parsed: OmegaOpenApiSpec;
  try {
    parsed = JSON.parse(raw) as OmegaOpenApiSpec;
  } catch {
    throw new ProviderRequestError('OmegaTech /openapi.json returned invalid JSON.', {
      httpStatus: 502,
      code: 'OMEGATECH_SPEC_INVALID',
      retryable: false,
    });
  }

  const rawEndpoints = Array.isArray(parsed.endpoints) ? parsed.endpoints : [];
  const db = getDb();
  const now = new Date().toISOString();

  const upsert = db.prepare(`
    INSERT INTO omega_endpoint_catalog (
      route, name, description, category, methods_json, params_schema_json,
      requires_auth, capability_type, is_maintenance, discovered_at
    ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
    ON CONFLICT(route) DO UPDATE SET
      name = excluded.name,
      description = excluded.description,
      category = excluded.category,
      methods_json = excluded.methods_json,
      params_schema_json = excluded.params_schema_json,
      capability_type = excluded.capability_type,
      is_maintenance = excluded.is_maintenance,
      discovered_at = excluded.discovered_at
  `);

  const chatAndImageModels: DiscoveredModelPayload[] = [];

  const tx = db.transaction(() => {
    for (const ep of rawEndpoints) {
      if (!ep.route || typeof ep.route !== 'string') continue;
      const methods = Array.isArray(ep.methods) && ep.methods.length > 0 ? ep.methods : ['GET'];
      const category = ep.category || 'General';
      const description = ep.description || '';
      const capability = classifyOmegaCapability(ep.route, category, description);

      const paramsList: OmegaEndpointParam[] = [];
      if (ep.paramsSchema && typeof ep.paramsSchema === 'object') {
        for (const [paramName, spec] of Object.entries(ep.paramsSchema)) {
          paramsList.push({
            name: paramName,
            type: spec?.type || 'string',
            required: Boolean(spec?.required),
            defaultValue: spec?.default,
            enumValues: Array.isArray(spec?.enum) ? spec.enum : undefined,
            description: spec?.description || '',
          });
        }
      }

      upsert.run(
        ep.route,
        ep.name || ep.route,
        description,
        category,
        JSON.stringify(methods),
        JSON.stringify(paramsList),
        capability,
        ep.isMaintenance ? 1 : 0,
        now
      );

      if ((capability === 'chat' || capability === 'image_generation') && !ep.isMaintenance) {
        chatAndImageModels.push({
          modelId: ep.route,
          displayName: `${ep.name || ep.route} (${ep.route})`,
          description: description || `OmegaTech ${category} endpoint`,
          inputModalities: ['text'],
          outputModalities: capability === 'image_generation' ? ['image'] : ['text'],
          contextLength: null,
          supportsStreaming: false,
          supportsToolCalling: false,
          supportsVision: paramsList.some((p) => p.name.toLowerCase().includes('image')),
          supportsImageGeneration: capability === 'image_generation',
          supportsStructuredOutput: false,
          supportsEmbeddings: false,
          supportsReasoning: false,
          pricing: { promptPerMillionUsd: 0, completionPerMillionUsd: 0, currency: 'USD' },
          freeTierStatus: 'free',
          verifiedAt: null,
        });
      }
    }
  });
  tx();

  if (chatAndImageModels.length > 0) {
    upsertDiscoveredModels('omegatech', chatAndImageModels);
  }

  recordActivity({
    eventType: 'settings_updated',
    title: `Refreshed OmegaTech OpenAPI catalog (${rawEndpoints.length} endpoints)`,
    details: `Synced ${chatAndImageModels.length} AI chat/image endpoints into model catalog`,
    entityType: 'provider',
    entityId: 'omegatech',
    severity: 'success',
  });

  return {
    totalDiscovered: rawEndpoints.length,
    endpoints: listOmegaCatalog(),
  };
}

export async function testOmegaEndpoint(input: {
  route: string;
  method?: string;
  params?: Record<string, unknown>;
  baseUrl?: string;
}): Promise<OmegaEndpointTestResult> {
  const route = requireNonEmptyString(input.route, 'route', 200);
  if (!route.startsWith('/api/')) {
    throw new ValidationError('OmegaTech route must begin with "/api/".');
  }

  const method = (input.method || 'POST').toUpperCase();
  if (method !== 'GET' && method !== 'POST') {
    throw new ValidationError('OmegaTech endpoint test supports GET or POST.');
  }

  const params = input.params && typeof input.params === 'object' ? input.params : {};
  const baseUrl = (input.baseUrl || OMEGATECH_BASE_URL).replace(/\/+$/, '');
  const url = new URL(`${baseUrl}${route}`);
  const init: RequestInit = { method };

  if (method === 'GET') {
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && String(v).length > 0) {
        url.searchParams.set(k, String(v));
      }
    }
  } else {
    init.headers = { 'Content-Type': 'application/json' };
    init.body = JSON.stringify(params);
  }

  const started = performance.now();
  let httpStatus: number | null = null;
  let responseType: string | null = null;
  let success = false;
  let responsePreview = '';
  let errorMessage: string | null = null;

  try {
    const res = await omegaFetch(url.toString(), init, 25000);
    httpStatus = res.status;
    responseType = res.headers.get('content-type') || 'unknown';
    const raw = await res.text();
    responsePreview = raw.slice(0, 1200);

    let parsedSuccess = res.ok;
    try {
      const json = JSON.parse(raw) as { success?: boolean; error?: string };
      if (json.success === false) {
        parsedSuccess = false;
        errorMessage = json.error || `HTTP ${res.status}`;
      }
    } catch {
      // Non-JSON response
    }

    success = res.ok && parsedSuccess;
    if (!success && !errorMessage) {
      errorMessage = `HTTP ${res.status}: ${raw.slice(0, 200)}`;
    }
  } catch (err) {
    errorMessage = err instanceof Error ? err.message : 'OmegaTech request failed.';
    responsePreview = errorMessage;
  }

  const latencyMs = Math.max(1, Math.round(performance.now() - started));
  const testedAt = new Date().toISOString();
  const id = randomUUID();
  const db = getDb();

  db.prepare(
    `INSERT INTO omega_endpoint_tests (
      id, route, method, request_params_json, http_status, response_type, success,
      latency_ms, response_preview, error_message, tested_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    route,
    method,
    JSON.stringify(params),
    httpStatus,
    responseType,
    success ? 1 : 0,
    latencyMs,
    responsePreview,
    errorMessage,
    testedAt
  );

  const healthStatus: OmegaEndpointRecord['healthStatus'] = success
    ? 'operational'
    : httpStatus === 429 || (httpStatus !== null && httpStatus >= 500)
      ? 'unavailable'
      : 'degraded';

  db.prepare(
    `UPDATE omega_endpoint_catalog
     SET last_tested_at = ?, last_http_status = ?, last_latency_ms = ?,
         last_response_type = ?, health_status = ?
     WHERE route = ?`
  ).run(testedAt, httpStatus, latencyMs, responseType, healthStatus, route);

  return {
    id,
    route,
    method,
    requestParams: params,
    httpStatus,
    responseType,
    success,
    latencyMs,
    responsePreview,
    errorMessage,
    testedAt,
  };
}

export async function verifyCoreOmegaEndpoints(
  baseUrl = OMEGATECH_BASE_URL
): Promise<OmegaEndpointTestResult[]> {
  const specs: Array<{
    route: string;
    method: 'POST';
    params: Record<string, unknown>;
  }> = [
    {
      route: '/api/ai/Gpt-4-mini',
      method: 'POST',
      params: { message: 'Reply with OK.', model: 'gpt-4o-mini' },
    },
    {
      route: '/api/ai/chatday',
      method: 'POST',
      params: {
        action: 'chat',
        model: 'openai/gpt-4o-mini',
        message: 'Reply with OK.',
        systemPrompt: 'Reply concisely.',
        history: [],
      },
    },
    {
      route: '/api/ai/gpt-4o-mini',
      method: 'POST',
      params: { message: 'Reply with OK.', prompt: 'Reply with OK.' },
    },
    {
      route: '/api/ai/Ai-gen-image',
      method: 'POST',
      params: {
        prompt: 'Minimalist dark geometric architecture wireframe, studio light',
        ratio: '1:1',
      },
    },
  ];

  const results: OmegaEndpointTestResult[] = [];
  for (const spec of specs) {
    results.push(
      await testOmegaEndpoint({
        route: spec.route,
        method: spec.method,
        params: spec.params,
        baseUrl,
      })
    );
  }
  return results;
}

function parseChatDayReply(replyRaw: string): string {
  // /api/ai/chatday returns SSE-formatted lines inside data.reply:
  // data: {"type":"text-delta","delta":"Hello"}
  if (!replyRaw.includes('data:')) return replyRaw;
  let assembled = '';
  for (const line of replyRaw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) continue;
    const payload = trimmed.slice(5).trim();
    if (!payload || payload === '[DONE]') continue;
    try {
      const parsed = JSON.parse(payload) as {
        type?: string;
        delta?: string;
        text?: string;
      };
      if (parsed.type === 'text-delta' && typeof parsed.delta === 'string') {
        assembled += parsed.delta;
      } else if (typeof parsed.text === 'string') {
        assembled += parsed.text;
      }
    } catch {
      // Ignore non-JSON frame lines like start/finish metadata
    }
  }
  return assembled.trim() || replyRaw;
}

export async function generateOmegaImage(input: {
  prompt: unknown;
  ratio?: unknown;
  baseUrl?: string;
}): Promise<OmegaImageGenerationResult> {
  const prompt = requireNonEmptyString(input.prompt, 'prompt', 2000);
  const ratio =
    input.ratio !== undefined
      ? requireEnum(input.ratio, OMEGATECH_IMAGE_RATIOS, 'ratio')
      : '1:1';

  const baseUrl = (input.baseUrl || OMEGATECH_BASE_URL).replace(/\/+$/, '');
  const endpointUrl = `${baseUrl}/api/ai/Ai-gen-image`;
  const started = performance.now();

  const res = await omegaFetch(
    endpointUrl,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt, ratio }),
    },
    35000
  );

  const rawText = await res.text();
  const latencyMs = Math.max(1, Math.round(performance.now() - started));

  if (!res.ok) {
    throw new ProviderRequestError(
      `OmegaTech image generation failed (HTTP ${res.status}): ${rawText.slice(0, 200)}`,
      { httpStatus: res.status, code: 'OMEGATECH_IMAGE_ERROR', retryable: res.status >= 500 || res.status === 429 }
    );
  }

  const json = JSON.parse(rawText) as {
    success?: boolean;
    error?: string;
    data?: {
      prompt?: string;
      ratio?: string;
      model?: string;
      imageUrl?: string;
      shareUrl?: string;
      bytes?: number;
      cdnExpiresAt?: string;
    };
  };

  if (!json.success || !json.data?.imageUrl) {
    throw new ProviderRequestError(
      json.error || 'OmegaTech image endpoint did not return an imageUrl.',
      { httpStatus: 502, code: 'OMEGATECH_IMAGE_INVALID', retryable: false }
    );
  }

  recordActivity({
    eventType: 'tool_executed',
    title: 'Generated image via OmegaTech (/api/ai/Ai-gen-image)',
    details: `Ratio: ${ratio} · Model: ${json.data.model || 'flux_dev'} · Prompt: "${prompt.slice(0, 60)}"`,
    entityType: 'provider',
    entityId: 'omegatech',
    severity: 'success',
  });

  return {
    prompt: json.data.prompt || prompt,
    ratio,
    model: json.data.model || 'flux_dev',
    imageUrl: json.data.imageUrl,
    shareUrl: json.data.shareUrl ?? null,
    bytes: typeof json.data.bytes === 'number' ? json.data.bytes : null,
    cdnExpiresAt: json.data.cdnExpiresAt ?? null,
    latencyMs,
  };
}

export const omegaTechAdapter: ProviderAdapter = {
  async testConnection(
    provider: ProviderDefinition,
    _credential: ResolvedCredential
  ): Promise<ProviderTestResult> {
    const started = performance.now();
    try {
      const specUrl = `${provider.baseUrl.replace(/\/+$/, '')}/openapi.json`;
      const res = await omegaFetch(specUrl, { method: 'GET' }, 15000);
      const latencyMs = Math.max(1, Math.round(performance.now() - started));
      const raw = await res.text();
      if (!res.ok) {
        return {
          ok: false,
          connectionStatus: 'error',
          healthStatus: 'unavailable',
          httpStatus: res.status,
          latencyMs,
          message: `OmegaTech OpenAPI spec returned HTTP ${res.status}.`,
        };
      }

      const parsed = JSON.parse(raw) as OmegaOpenApiSpec;
      const count = Array.isArray(parsed.endpoints) ? parsed.endpoints.length : 0;
      return {
        ok: true,
        connectionStatus: 'connected',
        healthStatus: 'healthy',
        httpStatus: 200,
        latencyMs,
        message: `Connected to OmegaTech Public API (${count} endpoints listed in /openapi.json).`,
        modelAvailableCount: count,
      };
    } catch (err) {
      return {
        ok: false,
        connectionStatus: 'error',
        healthStatus: 'unavailable',
        httpStatus: null,
        latencyMs: Math.max(1, Math.round(performance.now() - started)),
        message: err instanceof Error ? err.message : 'OmegaTech connection check failed.',
      };
    }
  },

  async discoverModels(
    provider: ProviderDefinition,
    _credential: ResolvedCredential | null
  ): Promise<DiscoveredModelPayload[]> {
    await discoverOmegaCatalog(provider.baseUrl);
    const catalog = listOmegaCatalog();
    const now = new Date().toISOString();
    return catalog
      .filter((e) => (e.capabilityType === 'chat' || e.capabilityType === 'image_generation') && !e.isMaintenance)
      .map((e) => ({
        modelId: e.route,
        displayName: `${e.name} (${e.route})`,
        description: e.description || `OmegaTech ${e.category} endpoint`,
        inputModalities: ['text'],
        outputModalities: e.capabilityType === 'image_generation' ? ['image'] : ['text'],
        contextLength: null,
        supportsStreaming: false,
        supportsToolCalling: false,
        supportsVision: e.params.some((p: OmegaEndpointParam) => p.name.toLowerCase().includes('image')),
        supportsImageGeneration: e.capabilityType === 'image_generation',
        supportsStructuredOutput: false,
        supportsEmbeddings: false,
        supportsReasoning: false,
        pricing: { promptPerMillionUsd: 0, completionPerMillionUsd: 0, currency: 'USD' },
        freeTierStatus: 'free',
        verifiedAt: e.lastTestedAt || now,
      }));
  },

  async executeChat(
    request: NormalizedChatRequest,
    streamHandlers?: NormalizedStreamHandlers
  ): Promise<NormalizedChatResponse> {
    const route = request.modelId?.startsWith('/api/')
      ? request.modelId
      : request.provider.defaultModel || '/api/ai/Gpt-4-mini';
    const baseUrl = request.provider.baseUrl.replace(/\/+$/, '');
    const endpointUrl = `${baseUrl}${route}`;

    const userMessages = request.messages.filter((m) => m.role === 'user');
    const latestUserMessage = userMessages[userMessages.length - 1]?.content || '';
    if (!latestUserMessage.trim()) {
      throw new ProviderRequestError('Cannot send an empty prompt to OmegaTech.', {
        httpStatus: 400,
        code: 'EMPTY_PROMPT',
        retryable: false,
      });
    }

    const started = performance.now();

    // 1. /api/ai/chatday: supports systemPrompt + history natively
    if (route.toLowerCase() === '/api/ai/chatday') {
      const historyPayload = request.messages
        .slice(0, -1)
        .filter((m) => m.role === 'user' || m.role === 'assistant')
        .slice(-10)
        .map((m) => ({
          role: m.role,
          content: m.content,
        }));

      const res = await omegaFetch(
        endpointUrl,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'chat',
            model: 'openai/gpt-4o-mini',
            message: latestUserMessage,
            systemPrompt: (request.systemInstruction || '').slice(0, 3000),
            history: historyPayload,
          }),
        },
        25000,
        request.signal
      );

      const raw = await res.text();
      if (!res.ok) {
        throw new ProviderRequestError(
          `OmegaTech ${route} returned HTTP ${res.status}: ${raw.slice(0, 200)}`,
          {
            httpStatus: res.status,
            code: res.status === 429 ? 'RATE_LIMITED' : 'OMEGATECH_ERROR',
            retryable: res.status === 429 || res.status >= 500,
          }
        );
      }

      const json = JSON.parse(raw) as {
        success?: boolean;
        error?: string;
        data?: { reply?: string };
      };
      if (json.success === false || !json.data?.reply) {
        throw new ProviderRequestError(json.error || `OmegaTech ${route} returned no reply.`, {
          httpStatus: 502,
          code: 'OMEGATECH_ERROR',
          retryable: false,
        });
      }

      const text = parseChatDayReply(json.data.reply);
      if (text && streamHandlers) streamHandlers.onTextDelta(text);

      return {
        text,
        toolCalls: [],
        actualModelId: `${route} (openai/gpt-4o-mini)`,
        latencyMs: Math.max(1, Math.round(performance.now() - started)),
        tokenUsage: {
          promptTokens: null,
          completionTokens: null,
          totalTokens: null,
          reported: false,
        },
      };
    }

    // 2. /api/ai/Gpt-4-mini (and compatible single-message routes)
    const contextSnippet =
      request.messages.length > 1
        ? request.messages
            .slice(-5, -1)
            .filter((m) => m.role === 'user' || m.role === 'assistant')
            .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content.slice(0, 400)}`)
            .join('\n')
        : '';

    const composedPrompt = contextSnippet
      ? `${(request.systemInstruction || '').slice(0, 600)}\n\nRecent context:\n${contextSnippet}\n\nUser: ${latestUserMessage}`
      : latestUserMessage;

    const payload =
      route === '/api/ai/Gpt-4-mini'
        ? { message: composedPrompt, model: 'gpt-4o-mini' }
        : { message: composedPrompt, prompt: composedPrompt };

    const res = await omegaFetch(
      endpointUrl,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      25000,
      request.signal
    );

    const raw = await res.text();
    if (!res.ok) {
      let errDetail = raw.slice(0, 220);
      try {
        const parsedErr = JSON.parse(raw) as { error?: string };
        if (parsedErr.error) errDetail = parsedErr.error;
      } catch {
        // Use raw text snippet
      }
      throw new ProviderRequestError(
        `OmegaTech ${route} returned HTTP ${res.status}: ${errDetail}`,
        {
          httpStatus: res.status,
          code: res.status === 429 ? 'RATE_LIMITED' : 'OMEGATECH_ERROR',
          retryable: res.status === 429 || res.status >= 500,
        }
      );
    }

    const json = JSON.parse(raw) as {
      success?: boolean;
      error?: string;
      model?: string;
      answer?: string;
      reply?: string;
      result?: string;
      data?: { answer?: string; reply?: string; text?: string };
    };

    if (json.success === false) {
      throw new ProviderRequestError(json.error || `OmegaTech ${route} failed.`, {
        httpStatus: 500,
        code: 'OMEGATECH_ERROR',
        retryable: false,
      });
    }

    const answer =
      json.answer ||
      json.reply ||
      json.result ||
      json.data?.answer ||
      json.data?.reply ||
      json.data?.text ||
      '';

    if (!answer) {
      throw new ProviderRequestError(`OmegaTech ${route} returned an empty response body.`, {
        httpStatus: 502,
        code: 'OMEGATECH_EMPTY_RESPONSE',
        retryable: true,
      });
    }

    if (streamHandlers) streamHandlers.onTextDelta(answer);

    return {
      text: answer,
      toolCalls: [],
      actualModelId: json.model ? `${route} (${json.model})` : route,
      latencyMs: Math.max(1, Math.round(performance.now() - started)),
      tokenUsage: {
        promptTokens: null,
        completionTokens: null,
        totalTokens: null,
        reported: false,
      },
    };
  },
};
