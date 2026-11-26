import { randomUUID } from 'node:crypto';
import type {
  ProviderAdapterType,
  ProviderAuthType,
  ProviderDefinition,
  ProviderHealthEntry,
  ProviderHealthStatus,
  ProviderVerificationStatus,
} from '../../../shared/types.ts';
import { getDb } from '../../db/database.ts';
import { NotFoundError, ValidationError } from '../../utils/errors.ts';
import {
  optionalString,
  requireEnum,
  requireNonEmptyString,
  validateProviderBaseUrl,
} from '../../utils/validation.ts';
import { recordActivity } from '../activityService.ts';
import { getLatestHealthByProvider } from './providerHealthService.ts';
import {
  addProviderKey,
  getEnvFallbackKeyRecord,
  listProviderKeys,
} from './providerKeyVault.ts';

interface ProviderRow {
  id: string;
  name: string;
  adapter_type: ProviderAdapterType;
  auth_type: ProviderAuthType;
  base_url: string;
  api_endpoint: string | null;
  default_model: string | null;
  is_custom: number;
  is_local: number;
  is_public_keyless: number;
  supports_streaming: number;
  supports_tool_calling: number;
  supports_discovery: number;
  custom_headers_json: string | null;
  request_format: ProviderDefinition['requestFormat'];
  enabled: number;
  created_at: string;
  updated_at: string;
}

interface BuiltinProviderSeed {
  id: string;
  name: string;
  adapterType: ProviderAdapterType;
  authType: ProviderAuthType;
  baseUrl: string;
  apiEndpoint: string | null;
  defaultModel: string | null;
  isLocal: boolean;
  isPublicKeyless: boolean;
  supportsStreaming: boolean;
  supportsToolCalling: boolean;
  supportsDiscovery: boolean;
  requestFormat: ProviderDefinition['requestFormat'];
}

export const BUILTIN_PROVIDERS: BuiltinProviderSeed[] = [
  {
    id: 'gemini',
    name: 'Google Gemini / AI Studio',
    adapterType: 'gemini',
    authType: 'api_key',
    baseUrl: 'https://generativelanguage.googleapis.com',
    apiEndpoint: '/v1beta/models',
    defaultModel: 'gemini-4-hydrogen',
    isLocal: false,
    isPublicKeyless: false,
    supportsStreaming: true,
    supportsToolCalling: true,
    supportsDiscovery: true,
    requestFormat: 'gemini',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    adapterType: 'openrouter',
    authType: 'bearer',
    baseUrl: 'https://openrouter.ai/api/v1',
    apiEndpoint: '/chat/completions',
    defaultModel: 'openrouter/free',
    isLocal: false,
    isPublicKeyless: false,
    supportsStreaming: true,
    supportsToolCalling: true,
    supportsDiscovery: true,
    requestFormat: 'openai',
  },
  {
    id: 'openai',
    name: 'OpenAI',
    adapterType: 'openai',
    authType: 'bearer',
    baseUrl: 'https://api.openai.com/v1',
    apiEndpoint: '/chat/completions',
    defaultModel: 'gpt-4o-mini',
    isLocal: false,
    isPublicKeyless: false,
    supportsStreaming: true,
    supportsToolCalling: true,
    supportsDiscovery: true,
    requestFormat: 'openai',
  },
  {
    id: 'anthropic',
    name: 'Anthropic Claude',
    adapterType: 'anthropic',
    authType: 'x_api_key',
    baseUrl: 'https://api.anthropic.com/v1',
    apiEndpoint: '/messages',
    defaultModel: 'claude-sonnet-4-20250514',
    isLocal: false,
    isPublicKeyless: false,
    supportsStreaming: true,
    supportsToolCalling: true,
    supportsDiscovery: true,
    requestFormat: 'anthropic',
  },
  {
    id: 'groq',
    name: 'Groq',
    adapterType: 'openai_compatible',
    authType: 'bearer',
    baseUrl: 'https://api.groq.com/openai/v1',
    apiEndpoint: '/chat/completions',
    defaultModel: 'llama-3.3-70b-versatile',
    isLocal: false,
    isPublicKeyless: false,
    supportsStreaming: true,
    supportsToolCalling: true,
    supportsDiscovery: true,
    requestFormat: 'openai',
  },
  {
    id: 'cerebras',
    name: 'Cerebras',
    adapterType: 'openai_compatible',
    authType: 'bearer',
    baseUrl: 'https://api.cerebras.ai/v1',
    apiEndpoint: '/chat/completions',
    defaultModel: 'llama-3.3-70b',
    isLocal: false,
    isPublicKeyless: false,
    supportsStreaming: true,
    supportsToolCalling: true,
    supportsDiscovery: true,
    requestFormat: 'openai',
  },
  {
    id: 'cloudflare',
    name: 'Cloudflare Workers AI',
    adapterType: 'cloudflare',
    authType: 'bearer',
    baseUrl: 'https://api.cloudflare.com/client/v4',
    apiEndpoint: '/ai/v1/chat/completions',
    defaultModel: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    isLocal: false,
    isPublicKeyless: false,
    supportsStreaming: true,
    supportsToolCalling: false,
    supportsDiscovery: false,
    requestFormat: 'openai',
  },
  {
    id: 'nvidia',
    name: 'NVIDIA NIM',
    adapterType: 'openai_compatible',
    authType: 'bearer',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    apiEndpoint: '/chat/completions',
    defaultModel: 'meta/llama-3.1-70b-instruct',
    isLocal: false,
    isPublicKeyless: false,
    supportsStreaming: true,
    supportsToolCalling: true,
    supportsDiscovery: true,
    requestFormat: 'openai',
  },
  {
    id: 'sambanova',
    name: 'SambaNova',
    adapterType: 'openai_compatible',
    authType: 'bearer',
    baseUrl: 'https://api.sambanova.ai/v1',
    apiEndpoint: '/chat/completions',
    defaultModel: 'Meta-Llama-3.3-70B-Instruct',
    isLocal: false,
    isPublicKeyless: false,
    supportsStreaming: true,
    supportsToolCalling: true,
    supportsDiscovery: true,
    requestFormat: 'openai',
  },
  {
    id: 'mistral',
    name: 'Mistral AI',
    adapterType: 'openai_compatible',
    authType: 'bearer',
    baseUrl: 'https://api.mistral.ai/v1',
    apiEndpoint: '/chat/completions',
    defaultModel: 'mistral-small-latest',
    isLocal: false,
    isPublicKeyless: false,
    supportsStreaming: true,
    supportsToolCalling: true,
    supportsDiscovery: true,
    requestFormat: 'openai',
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    adapterType: 'openai_compatible',
    authType: 'bearer',
    baseUrl: 'https://api.deepseek.com/v1',
    apiEndpoint: '/chat/completions',
    defaultModel: 'deepseek-chat',
    isLocal: false,
    isPublicKeyless: false,
    supportsStreaming: true,
    supportsToolCalling: true,
    supportsDiscovery: true,
    requestFormat: 'openai',
  },
  {
    id: 'cohere',
    name: 'Cohere',
    adapterType: 'cohere',
    authType: 'bearer',
    baseUrl: 'https://api.cohere.com',
    apiEndpoint: '/v2/chat',
    defaultModel: 'command-a-03-2025',
    isLocal: false,
    isPublicKeyless: false,
    supportsStreaming: true,
    supportsToolCalling: true,
    supportsDiscovery: true,
    requestFormat: 'cohere',
  },
  {
    id: 'together',
    name: 'Together AI',
    adapterType: 'openai_compatible',
    authType: 'bearer',
    baseUrl: 'https://api.together.xyz/v1',
    apiEndpoint: '/chat/completions',
    defaultModel: 'meta-llama/Llama-3.3-70B-Instruct-Turbo',
    isLocal: false,
    isPublicKeyless: false,
    supportsStreaming: true,
    supportsToolCalling: true,
    supportsDiscovery: true,
    requestFormat: 'openai',
  },
  {
    id: 'fireworks',
    name: 'Fireworks AI',
    adapterType: 'openai_compatible',
    authType: 'bearer',
    baseUrl: 'https://api.fireworks.ai/inference/v1',
    apiEndpoint: '/chat/completions',
    defaultModel: 'accounts/fireworks/models/llama-v3p3-70b-instruct',
    isLocal: false,
    isPublicKeyless: false,
    supportsStreaming: true,
    supportsToolCalling: true,
    supportsDiscovery: true,
    requestFormat: 'openai',
  },
  {
    id: 'huggingface',
    name: 'Hugging Face Inference',
    adapterType: 'openai_compatible',
    authType: 'bearer',
    baseUrl: 'https://router.huggingface.co/v1',
    apiEndpoint: '/chat/completions',
    defaultModel: 'Qwen/Qwen2.5-72B-Instruct',
    isLocal: false,
    isPublicKeyless: false,
    supportsStreaming: true,
    supportsToolCalling: true,
    supportsDiscovery: true,
    requestFormat: 'openai',
  },
  {
    id: 'perplexity',
    name: 'Perplexity',
    adapterType: 'openai_compatible',
    authType: 'bearer',
    baseUrl: 'https://api.perplexity.ai',
    apiEndpoint: '/chat/completions',
    defaultModel: 'sonar',
    isLocal: false,
    isPublicKeyless: false,
    supportsStreaming: true,
    supportsToolCalling: false,
    supportsDiscovery: false,
    requestFormat: 'openai',
  },
  {
    id: 'xai',
    name: 'xAI / Grok',
    adapterType: 'openai_compatible',
    authType: 'bearer',
    baseUrl: 'https://api.x.ai/v1',
    apiEndpoint: '/chat/completions',
    defaultModel: 'grok-3-mini',
    isLocal: false,
    isPublicKeyless: false,
    supportsStreaming: true,
    supportsToolCalling: true,
    supportsDiscovery: true,
    requestFormat: 'openai',
  },
  {
    id: 'qwen',
    name: 'Qwen / Alibaba DashScope',
    adapterType: 'openai_compatible',
    authType: 'bearer',
    baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
    apiEndpoint: '/chat/completions',
    defaultModel: 'qwen-plus',
    isLocal: false,
    isPublicKeyless: false,
    supportsStreaming: true,
    supportsToolCalling: true,
    supportsDiscovery: true,
    requestFormat: 'openai',
  },
  {
    id: 'ai21',
    name: 'AI21 Labs',
    adapterType: 'openai_compatible',
    authType: 'bearer',
    baseUrl: 'https://api.ai21.com/studio/v1',
    apiEndpoint: '/chat/completions',
    defaultModel: 'jamba-mini',
    isLocal: false,
    isPublicKeyless: false,
    supportsStreaming: true,
    supportsToolCalling: true,
    supportsDiscovery: false,
    requestFormat: 'openai',
  },
  {
    id: 'replicate',
    name: 'Replicate',
    adapterType: 'replicate',
    authType: 'bearer',
    baseUrl: 'https://api.replicate.com/v1',
    apiEndpoint: '/predictions',
    defaultModel: 'meta/meta-llama-3-70b-instruct',
    isLocal: false,
    isPublicKeyless: false,
    supportsStreaming: false,
    supportsToolCalling: false,
    supportsDiscovery: false,
    requestFormat: 'replicate',
  },
  {
    id: 'deepinfra',
    name: 'DeepInfra',
    adapterType: 'openai_compatible',
    authType: 'bearer',
    baseUrl: 'https://api.deepinfra.com/v1/openai',
    apiEndpoint: '/chat/completions',
    defaultModel: 'meta-llama/Llama-3.3-70B-Instruct',
    isLocal: false,
    isPublicKeyless: false,
    supportsStreaming: true,
    supportsToolCalling: true,
    supportsDiscovery: true,
    requestFormat: 'openai',
  },
  {
    id: 'novita',
    name: 'Novita AI',
    adapterType: 'openai_compatible',
    authType: 'bearer',
    baseUrl: 'https://api.novita.ai/v3/openai',
    apiEndpoint: '/chat/completions',
    defaultModel: 'meta-llama/llama-3.3-70b-instruct',
    isLocal: false,
    isPublicKeyless: false,
    supportsStreaming: true,
    supportsToolCalling: true,
    supportsDiscovery: true,
    requestFormat: 'openai',
  },
  {
    id: 'zai',
    name: 'Z.ai / GLM',
    adapterType: 'openai_compatible',
    authType: 'bearer',
    baseUrl: 'https://api.z.ai/api/paas/v4',
    apiEndpoint: '/chat/completions',
    defaultModel: 'glm-4.5-air',
    isLocal: false,
    isPublicKeyless: false,
    supportsStreaming: true,
    supportsToolCalling: true,
    supportsDiscovery: false,
    requestFormat: 'openai',
  },
  {
    id: 'ollama',
    name: 'Ollama (Local)',
    adapterType: 'ollama',
    authType: 'keyless',
    baseUrl: 'http://127.0.0.1:11434',
    apiEndpoint: '/v1/chat/completions',
    defaultModel: null,
    isLocal: true,
    isPublicKeyless: false,
    supportsStreaming: true,
    supportsToolCalling: true,
    supportsDiscovery: true,
    requestFormat: 'openai',
  },
  {
    id: 'lmstudio',
    name: 'LM Studio (Local)',
    adapterType: 'openai_compatible',
    authType: 'none_optional',
    baseUrl: 'http://127.0.0.1:1234/v1',
    apiEndpoint: '/chat/completions',
    defaultModel: null,
    isLocal: true,
    isPublicKeyless: false,
    supportsStreaming: true,
    supportsToolCalling: true,
    supportsDiscovery: true,
    requestFormat: 'openai',
  },
  {
    id: 'local_openai',
    name: 'Local OpenAI-Compatible Server',
    adapterType: 'openai_compatible',
    authType: 'none_optional',
    baseUrl: 'http://127.0.0.1:8080/v1',
    apiEndpoint: '/chat/completions',
    defaultModel: null,
    isLocal: true,
    isPublicKeyless: false,
    supportsStreaming: true,
    supportsToolCalling: true,
    supportsDiscovery: true,
    requestFormat: 'openai',
  },
  {
    id: 'omegatech',
    name: 'OmegaTech Public API',
    adapterType: 'omegatech_public_api',
    authType: 'keyless',
    baseUrl: 'https://api.omegatech.app',
    apiEndpoint: '/api/ai/Gpt-4-mini',
    defaultModel: '/api/ai/Gpt-4-mini',
    isLocal: false,
    isPublicKeyless: true,
    supportsStreaming: false,
    supportsToolCalling: false,
    supportsDiscovery: true,
    requestFormat: 'omegatech',
  },
];

let seeded = false;

export function ensureProvidersSeeded(): void {
  if (seeded) return;
  const db = getDb();
  const now = new Date().toISOString();

  const insert = db.prepare(`
    INSERT OR IGNORE INTO providers (
      id, name, adapter_type, auth_type, base_url, api_endpoint, default_model,
      is_custom, is_local, is_public_keyless, supports_streaming, supports_tool_calling,
      supports_discovery, custom_headers_json, request_format, enabled, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, NULL, ?, 1, ?, ?)
  `);

  const tx = db.transaction(() => {
    for (const p of BUILTIN_PROVIDERS) {
      insert.run(
        p.id,
        p.name,
        p.adapterType,
        p.authType,
        p.baseUrl,
        p.apiEndpoint,
        p.defaultModel,
        p.isLocal ? 1 : 0,
        p.isPublicKeyless ? 1 : 0,
        p.supportsStreaming ? 1 : 0,
        p.supportsToolCalling ? 1 : 0,
        p.supportsDiscovery ? 1 : 0,
        p.requestFormat,
        now,
        now
      );
    }
  });
  tx();
  seeded = true;
}

export const PRIORITY_PROVIDER_IDS = [
  'gemini',
  'openrouter',
  'groq',
  'cerebras',
  'nvidia',
  'cloudflare',
  'ollama',
  'omegatech',
] as const;

const LOCAL_SETUP_GUIDANCE: Record<string, string> = {
  ollama:
    'Run "ollama serve" locally at http://127.0.0.1:11434 (or your LAN host) and pull at least one model (e.g. "ollama pull llama3.2" or "ollama pull qwen2.5:7b").',
  lmstudio:
    'Open LM Studio, load a downloaded GGUF model, and start the Local Inference Server on http://127.0.0.1:1234/v1.',
  local_openai:
    'Start your local OpenAI-compatible server (vLLM, llama.cpp server, or LocalAI) on http://127.0.0.1:8080/v1.',
};

function deriveVerificationAndHealth(
  row: ProviderRow,
  keys: ReturnType<typeof listProviderKeys>,
  envKey: ReturnType<typeof getEnvFallbackKeyRecord>,
  latestHealth: ProviderHealthEntry | undefined
): { healthStatus: ProviderHealthStatus; verificationStatus: ProviderVerificationStatus } {
  const requiresCredential = row.auth_type !== 'keyless' && row.auth_type !== 'none_optional';
  const hasUsableVaultKey = keys.some(
    (k) => !k.isEnvManaged && k.enabled && k.connectionStatus !== 'invalid' && k.connectionStatus !== 'expired'
  );
  const hasAnyCredential = hasUsableVaultKey || Boolean(envKey);

  if (latestHealth) {
    if (latestHealth.verificationStatus) {
      return {
        healthStatus:
          latestHealth.verificationStatus === 'operational'
            ? 'healthy'
            : latestHealth.verificationStatus === 'rate_limited'
              ? 'rate_limited'
              : latestHealth.verificationStatus === 'auth_successful' ||
                  latestHealth.verificationStatus === 'model_verified'
                ? 'degraded'
                : 'unavailable',
        verificationStatus: latestHealth.verificationStatus,
      };
    }

    if (latestHealth.status === 'healthy') {
      return { healthStatus: 'healthy', verificationStatus: 'operational' };
    }
    if (latestHealth.status === 'rate_limited') {
      return { healthStatus: 'rate_limited', verificationStatus: 'rate_limited' };
    }
    if (latestHealth.httpStatus === 401 || latestHealth.httpStatus === 403 || latestHealth.httpStatus === 400) {
      return { healthStatus: 'unavailable', verificationStatus: 'configuration_error' };
    }
    return { healthStatus: latestHealth.status, verificationStatus: 'unavailable' };
  }

  // No real verified probe/request has occurred yet -> NEVER claim Operational/Healthy!
  if (requiresCredential && !hasAnyCredential) {
    return { healthStatus: 'unconfigured', verificationStatus: 'credentials_missing' };
  }
  if (hasAnyCredential) {
    return { healthStatus: 'unconfigured', verificationStatus: 'configured' };
  }
  return { healthStatus: 'unconfigured', verificationStatus: 'registered' };
}

function mapProviderRow(
  row: ProviderRow,
  healthMap: Map<string, ProviderHealthEntry>
): ProviderDefinition {
  const db = getDb();
  const keys = listProviderKeys(row.id);
  const envKey = getEnvFallbackKeyRecord(row.id);

  const modelStats = db
    .prepare(
      `SELECT
        COUNT(*) AS total,
        SUM(CASE WHEN free_tier_status = 'free' THEN 1 ELSE 0 END) AS free_count
       FROM models WHERE provider_id = ?`
    )
    .get(row.id) as { total: number; free_count: number | null };

  const latestHealth = healthMap.get(row.id);
  const lastSuccessRow = db
    .prepare(
      `SELECT MAX(last_success_at) AS last_success
       FROM provider_keys WHERE provider_id = ?`
    )
    .get(row.id) as { last_success: string | null } | undefined;

  const usageSuccessRow = db
    .prepare(
      `SELECT MAX(created_at) AS last_success
       FROM provider_usage WHERE provider_id = ? AND status = 'success'`
    )
    .get(row.id) as { last_success: string | null } | undefined;

  let customHeaders: Record<string, string> | null = null;
  if (row.custom_headers_json) {
    try {
      customHeaders = JSON.parse(row.custom_headers_json) as Record<string, string>;
    } catch {
      customHeaders = null;
    }
  }

  const { healthStatus, verificationStatus } = deriveVerificationAndHealth(
    row,
    keys,
    envKey,
    latestHealth
  );

  const lastSuccessAt =
    [lastSuccessRow?.last_success, usageSuccessRow?.last_success]
      .filter((v): v is string => Boolean(v))
      .sort()
      .pop() ?? null;

  const isPriority = (PRIORITY_PROVIDER_IDS as readonly string[]).includes(row.id);
  const setupInstructions =
    LOCAL_SETUP_GUIDANCE[row.id] ??
    (row.is_local
      ? `Ensure your local inference server is running at ${row.base_url} with at least one loaded model.`
      : row.id === 'cloudflare'
        ? 'Store Cloudflare credentials in the vault using "ACCOUNT_ID::API_TOKEN" format.'
        : null);

  return {
    id: row.id,
    name: row.name,
    adapterType: row.adapter_type,
    authType: row.auth_type,
    baseUrl: row.base_url,
    apiEndpoint: row.api_endpoint,
    defaultModel: row.default_model,
    isCustom: row.is_custom === 1,
    isLocal: row.is_local === 1,
    isPublicKeyless: row.is_public_keyless === 1,
    supportsStreaming: row.supports_streaming === 1,
    supportsToolCalling: row.supports_tool_calling === 1,
    supportsDiscovery: row.supports_discovery === 1,
    customHeaders,
    requestFormat: row.request_format,
    enabled: row.enabled === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    keyCount: keys.length,
    enabledKeyCount: keys.filter((k) => k.enabled).length,
    modelCount: modelStats.total,
    freeModelCount: modelStats.free_count ?? 0,
    healthStatus,
    verificationStatus,
    isPriority,
    setupInstructions,
    lastSuccessAt,
    hasEnvKey: Boolean(envKey),
  };
}

export function listProviders(): ProviderDefinition[] {
  ensureProvidersSeeded();
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id, name, adapter_type, auth_type, base_url, api_endpoint, default_model,
              is_custom, is_local, is_public_keyless, supports_streaming, supports_tool_calling,
              supports_discovery, custom_headers_json, request_format, enabled, created_at, updated_at
       FROM providers
       ORDER BY
         CASE id
           WHEN 'gemini' THEN 1
           WHEN 'openrouter' THEN 2
           WHEN 'groq' THEN 3
           WHEN 'cerebras' THEN 4
           WHEN 'nvidia' THEN 5
           WHEN 'cloudflare' THEN 6
           WHEN 'ollama' THEN 7
           WHEN 'omegatech' THEN 8
           WHEN 'openai' THEN 9
           WHEN 'anthropic' THEN 10
           ELSE 20
         END,
         name ASC`
    )
    .all() as ProviderRow[];

  const healthMap = getLatestHealthByProvider();
  return rows.map((row) => mapProviderRow(row, healthMap));
}

export function getProviderById(id: string): ProviderDefinition {
  ensureProvidersSeeded();
  const db = getDb();
  const row = db
    .prepare(
      `SELECT id, name, adapter_type, auth_type, base_url, api_endpoint, default_model,
              is_custom, is_local, is_public_keyless, supports_streaming, supports_tool_calling,
              supports_discovery, custom_headers_json, request_format, enabled, created_at, updated_at
       FROM providers WHERE id = ?`
    )
    .get(id) as ProviderRow | undefined;

  if (!row) {
    throw new NotFoundError(`Provider "${id}" not found.`);
  }
  const healthMap = getLatestHealthByProvider();
  return mapProviderRow(row, healthMap);
}

const VALID_AUTH_TYPES = [
  'api_key',
  'bearer',
  'x_api_key',
  'custom_header',
  'keyless',
  'none_optional',
] as const;

const VALID_REQUEST_FORMATS = ['openai', 'anthropic', 'gemini'] as const;

export function createCustomProvider(input: {
  name: unknown;
  baseUrl: unknown;
  apiEndpoint?: unknown;
  authType?: unknown;
  apiKey?: unknown;
  defaultModel?: unknown;
  requestFormat?: unknown;
  supportsStreaming?: unknown;
  supportsDiscovery?: unknown;
  isLocal?: unknown;
  customHeaders?: unknown;
}): ProviderDefinition {
  ensureProvidersSeeded();
  const db = getDb();

  const name = requireNonEmptyString(input.name, 'name', 120);
  const isLocal = input.isLocal === true;
  const rawBaseUrl = requireNonEmptyString(input.baseUrl, 'baseUrl', 400);
  const baseUrl = validateProviderBaseUrl(rawBaseUrl, { allowLocalhost: isLocal });
  const apiEndpoint =
    optionalString(input.apiEndpoint, 'apiEndpoint', 200) || '/chat/completions';
  const authType =
    input.authType !== undefined
      ? requireEnum(input.authType, VALID_AUTH_TYPES, 'authType')
      : 'bearer';
  const defaultModel = optionalString(input.defaultModel, 'defaultModel', 160);
  const requestFormat =
    input.requestFormat !== undefined
      ? requireEnum(input.requestFormat, VALID_REQUEST_FORMATS, 'requestFormat')
      : 'openai';

  const supportsStreaming = input.supportsStreaming !== false;
  const supportsDiscovery = input.supportsDiscovery !== false;

  let customHeadersJson: string | null = null;
  if (input.customHeaders !== undefined && input.customHeaders !== null) {
    if (typeof input.customHeaders !== 'object' || Array.isArray(input.customHeaders)) {
      throw new ValidationError('customHeaders must be a key-value JSON object.');
    }
    const cleanHeaders: Record<string, string> = {};
    for (const [k, v] of Object.entries(input.customHeaders as Record<string, unknown>)) {
      if (typeof v === 'string' && k.trim().length > 0) {
        cleanHeaders[k.trim()] = v;
      }
    }
    customHeadersJson = JSON.stringify(cleanHeaders);
  }

  const adapterType: ProviderAdapterType =
    requestFormat === 'anthropic'
      ? 'anthropic'
      : requestFormat === 'gemini'
        ? 'gemini'
        : 'openai_compatible';

  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  const id = `custom_${slug || 'provider'}_${randomUUID().slice(0, 6)}`;
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO providers (
      id, name, adapter_type, auth_type, base_url, api_endpoint, default_model,
      is_custom, is_local, is_public_keyless, supports_streaming, supports_tool_calling,
      supports_discovery, custom_headers_json, request_format, enabled, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, 0, ?, 1, ?, ?, ?, 1, ?, ?)`
  ).run(
    id,
    name,
    adapterType,
    authType,
    baseUrl,
    apiEndpoint,
    defaultModel,
    isLocal ? 1 : 0,
    supportsStreaming ? 1 : 0,
    supportsDiscovery ? 1 : 0,
    customHeadersJson,
    requestFormat,
    now,
    now
  );

  if (typeof input.apiKey === 'string' && input.apiKey.trim().length > 0) {
    addProviderKey({
      providerId: id,
      label: 'Primary Key',
      secret: input.apiKey.trim(),
      ownerType: 'Personal',
      priority: 1,
      isPreferred: true,
    });
  }

  if (defaultModel) {
    db.prepare(
      `INSERT OR IGNORE INTO models (
        id, provider_id, model_id, display_name, description,
        input_modalities_json, output_modalities_json, context_length,
        supports_streaming, supports_tool_calling, supports_vision,
        supports_image_generation, supports_structured_output, supports_embeddings,
        supports_reasoning, pricing_json, free_tier_status, is_manual, discovered_at, verified_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, 1, 0, 0, 0, 0, 0, NULL, 'unknown', 1, ?, NULL)`
    ).run(
      `${id}:${defaultModel}`,
      id,
      defaultModel,
      defaultModel,
      `Configured default model for ${name}`,
      JSON.stringify(['text']),
      JSON.stringify(['text']),
      supportsStreaming ? 1 : 0,
      now
    );
  }

  recordActivity({
    eventType: 'settings_updated',
    title: `Registered custom provider: ${name}`,
    details: `${baseUrl}${apiEndpoint}`,
    entityType: 'provider',
    entityId: id,
    severity: 'success',
  });

  return getProviderById(id);
}

export function updateProviderConfig(
  id: string,
  input: {
    baseUrl?: unknown;
    defaultModel?: unknown;
    enabled?: unknown;
  }
): ProviderDefinition {
  const existing = getProviderById(id);
  const db = getDb();

  let baseUrl = existing.baseUrl;
  if (input.baseUrl !== undefined && typeof input.baseUrl === 'string' && input.baseUrl.trim()) {
    baseUrl = validateProviderBaseUrl(input.baseUrl, { allowLocalhost: existing.isLocal });
  }

  const defaultModel =
    input.defaultModel !== undefined
      ? optionalString(input.defaultModel, 'defaultModel', 200)
      : existing.defaultModel;
  const enabled = typeof input.enabled === 'boolean' ? input.enabled : existing.enabled;

  db.prepare(
    `UPDATE providers
     SET base_url = ?, default_model = ?, enabled = ?, updated_at = ?
     WHERE id = ?`
  ).run(baseUrl, defaultModel, enabled ? 1 : 0, new Date().toISOString(), id);

  return getProviderById(id);
}

export function deleteCustomProvider(id: string): void {
  const existing = getProviderById(id);
  if (!existing.isCustom) {
    throw new ValidationError('Built-in providers cannot be deleted; disable them instead.');
  }
  const db = getDb();
  db.prepare('DELETE FROM providers WHERE id = ?').run(id);
}
