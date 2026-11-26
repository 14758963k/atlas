import type {
  CostPreference,
  ModelRecord,
  ProviderDefinition,
  ProviderRouteConfig,
  RouteDecisionPreview,
  RoutingTaskType,
} from '../../../shared/types.ts';
import { getDb } from '../../db/database.ts';
import { optionalString, requireEnum } from '../../utils/validation.ts';
import { getSettings } from '../settingsService.ts';
import { isProviderInRateLimitCooldown } from './providerHealthService.ts';
import { resolveActiveCredentialsForProvider } from './providerKeyVault.ts';
import { ensureInitialModelsSeeded, getModelRecord, listModels } from './providerModelCatalog.ts';
import { ensureProvidersSeeded, getProviderById, listProviders } from './providerRegistry.ts';
import type { ResolvedCredential } from './providerTypes.ts';

export const VALID_TASK_TYPES: readonly RoutingTaskType[] = [
  'general',
  'coding',
  'reasoning',
  'research',
  'summarization',
  'vision',
  'image_generation',
  'embeddings',
  'structured_output',
  'tool_calling',
] as const;

const VALID_MODES = ['auto', 'manual'] as const;
const VALID_COST_PREFS = ['free_first', 'balanced', 'quality_first'] as const;

interface RouteRow {
  task_type: RoutingTaskType;
  mode: 'auto' | 'manual';
  preferred_provider_id: string | null;
  preferred_model_id: string | null;
  preferred_key_id: string | null;
  cost_preference: CostPreference;
  fallback_enabled: number;
  updated_at: string;
}

export interface RoutingCandidate {
  provider: ProviderDefinition;
  modelId: string;
  modelDisplayName: string;
  freeTierStatus: ModelRecord['freeTierStatus'];
  supportsStreaming: boolean;
  supportsToolCalling: boolean;
  credential: ResolvedCredential;
  reason: string;
}

let routesSeeded = false;

export function ensureRoutesSeeded(): void {
  if (routesSeeded) return;
  ensureProvidersSeeded();
  const db = getDb();
  const now = new Date().toISOString();
  const insert = db.prepare(`
    INSERT OR IGNORE INTO provider_routes (
      task_type, mode, preferred_provider_id, preferred_model_id, preferred_key_id,
      cost_preference, fallback_enabled, updated_at
    ) VALUES (?, 'auto', NULL, NULL, NULL, ?, 1, ?)
  `);

  const tx = db.transaction(() => {
    for (const taskType of VALID_TASK_TYPES) {
      const defaultCostPref: CostPreference =
        taskType === 'summarization' ? 'free_first' : 'balanced';
      insert.run(taskType, defaultCostPref, now);
    }
  });
  tx();
  routesSeeded = true;
}

function mapRouteRow(row: RouteRow): ProviderRouteConfig {
  return {
    taskType: row.task_type,
    mode: row.mode,
    preferredProviderId: row.preferred_provider_id,
    preferredModelId: row.preferred_model_id,
    preferredKeyId: row.preferred_key_id,
    costPreference: row.cost_preference,
    fallbackEnabled: row.fallback_enabled === 1,
    updatedAt: row.updated_at,
  };
}

export function listRouteConfigs(): ProviderRouteConfig[] {
  ensureRoutesSeeded();
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT task_type, mode, preferred_provider_id, preferred_model_id, preferred_key_id,
              cost_preference, fallback_enabled, updated_at
       FROM provider_routes`
    )
    .all() as RouteRow[];

  const orderMap = new Map(VALID_TASK_TYPES.map((t, i) => [t, i]));
  rows.sort((a, b) => (orderMap.get(a.task_type) ?? 99) - (orderMap.get(b.task_type) ?? 99));
  return rows.map(mapRouteRow);
}

export function getRouteConfig(taskType: RoutingTaskType): ProviderRouteConfig {
  ensureRoutesSeeded();
  const db = getDb();
  const row = db
    .prepare(
      `SELECT task_type, mode, preferred_provider_id, preferred_model_id, preferred_key_id,
              cost_preference, fallback_enabled, updated_at
       FROM provider_routes WHERE task_type = ?`
    )
    .get(taskType) as RouteRow | undefined;

  if (!row) {
    return {
      taskType,
      mode: 'auto',
      preferredProviderId: null,
      preferredModelId: null,
      preferredKeyId: null,
      costPreference: 'balanced',
      fallbackEnabled: true,
      updatedAt: new Date().toISOString(),
    };
  }
  return mapRouteRow(row);
}

export function updateRouteConfig(
  taskTypeInput: unknown,
  patch: {
    mode?: unknown;
    preferredProviderId?: unknown;
    preferredModelId?: unknown;
    preferredKeyId?: unknown;
    costPreference?: unknown;
    fallbackEnabled?: unknown;
  }
): ProviderRouteConfig {
  const taskType = requireEnum(taskTypeInput, VALID_TASK_TYPES, 'taskType');
  const existing = getRouteConfig(taskType);
  const db = getDb();

  const mode =
    patch.mode !== undefined ? requireEnum(patch.mode, VALID_MODES, 'mode') : existing.mode;
  const preferredProviderId =
    patch.preferredProviderId !== undefined
      ? optionalString(patch.preferredProviderId, 'preferredProviderId', 120)
      : existing.preferredProviderId;
  const preferredModelId =
    patch.preferredModelId !== undefined
      ? optionalString(patch.preferredModelId, 'preferredModelId', 200)
      : existing.preferredModelId;
  const preferredKeyId =
    patch.preferredKeyId !== undefined
      ? optionalString(patch.preferredKeyId, 'preferredKeyId', 120)
      : existing.preferredKeyId;
  const costPreference =
    patch.costPreference !== undefined
      ? requireEnum(patch.costPreference, VALID_COST_PREFS, 'costPreference')
      : existing.costPreference;
  const fallbackEnabled =
    typeof patch.fallbackEnabled === 'boolean' ? patch.fallbackEnabled : existing.fallbackEnabled;

  if (preferredProviderId) {
    getProviderById(preferredProviderId);
  }

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE provider_routes
     SET mode = ?, preferred_provider_id = ?, preferred_model_id = ?, preferred_key_id = ?,
         cost_preference = ?, fallback_enabled = ?, updated_at = ?
     WHERE task_type = ?`
  ).run(
    mode,
    preferredProviderId,
    preferredModelId,
    preferredKeyId,
    costPreference,
    fallbackEnabled ? 1 : 0,
    now,
    taskType
  );

  return getRouteConfig(taskType);
}

function getCredentialsForProvider(
  provider: ProviderDefinition,
  preferredKeyId?: string | null
): ResolvedCredential[] {
  const creds = resolveActiveCredentialsForProvider(provider.id, preferredKeyId);
  if (creds.length > 0) return creds;
  if (provider.authType === 'keyless' || provider.authType === 'none_optional') {
    return [
      {
        keyId: null,
        keyLabel: provider.isPublicKeyless ? 'Public Keyless' : 'Local Endpoint',
        secret: null,
        isEnvManaged: false,
      },
    ];
  }
  return [];
}

function selectModelForProvider(
  provider: ProviderDefinition,
  models: ModelRecord[],
  options: {
    taskType: RoutingTaskType;
    costPreference: CostPreference;
    requiresTools?: boolean;
    requiresStreaming?: boolean;
    requiresVision?: boolean;
    preferredModelId?: string | null;
  }
): ModelRecord | null {
  if (options.preferredModelId) {
    const exact = models.find((m) => m.modelId === options.preferredModelId);
    if (exact) return exact;
    // Allow manually specified model ID even if not yet cataloged
    return {
      id: `${provider.id}:${options.preferredModelId}`,
      providerId: provider.id,
      modelId: options.preferredModelId,
      displayName: options.preferredModelId,
      description: null,
      inputModalities: ['text'],
      outputModalities: ['text'],
      contextLength: null,
      supportsStreaming: provider.supportsStreaming,
      supportsToolCalling: provider.supportsToolCalling,
      supportsVision: false,
      supportsImageGeneration: options.taskType === 'image_generation',
      supportsStructuredOutput: false,
      supportsEmbeddings: options.taskType === 'embeddings',
      supportsReasoning: false,
      pricing: null,
      freeTierStatus: 'unknown',
      isManual: true,
      discoveredAt: new Date().toISOString(),
      verifiedAt: null,
    };
  }

  let eligible = models.filter((m) => {
    if (options.taskType === 'image_generation') return m.supportsImageGeneration;
    if (options.taskType === 'embeddings') return m.supportsEmbeddings;
    if (m.supportsImageGeneration || m.supportsEmbeddings) return false;
    if (options.requiresTools && !m.supportsToolCalling) return false;
    if (options.requiresVision && !m.supportsVision) return false;
    return true;
  });

  if (eligible.length === 0 && provider.defaultModel && options.taskType !== 'image_generation') {
    if (!options.requiresTools || provider.supportsToolCalling) {
      return {
        id: `${provider.id}:${provider.defaultModel}`,
        providerId: provider.id,
        modelId: provider.defaultModel,
        displayName: provider.defaultModel,
        description: null,
        inputModalities: ['text'],
        outputModalities: ['text'],
        contextLength: null,
        supportsStreaming: provider.supportsStreaming,
        supportsToolCalling: provider.supportsToolCalling,
        supportsVision: false,
        supportsImageGeneration: false,
        supportsStructuredOutput: false,
        supportsEmbeddings: false,
        supportsReasoning: false,
        pricing: null,
        freeTierStatus: provider.isPublicKeyless || provider.isLocal ? 'free' : 'unknown',
        isManual: false,
        discoveredAt: new Date().toISOString(),
        verifiedAt: null,
      };
    }
  }

  if (eligible.length === 0) return null;

  // Score models by task & cost preference
  eligible = [...eligible].sort((a, b) => {
    const score = (m: ModelRecord) => {
      let s = 0;
      if (options.costPreference === 'free_first') {
        if (m.freeTierStatus === 'free') s += 40;
        else if (m.freeTierStatus === 'freemium') s += 20;
      } else if (options.costPreference === 'balanced') {
        if (m.freeTierStatus === 'free' || m.freeTierStatus === 'freemium') s += 18;
      } else {
        if (m.supportsReasoning) s += 25;
        if (m.freeTierStatus === 'paid') s += 10;
      }

      if (
        (options.taskType === 'coding' || options.taskType === 'reasoning') &&
        m.supportsReasoning
      ) {
        s += 22;
      }
      if (options.taskType === 'tool_calling' && m.supportsToolCalling) {
        s += 18;
      }
      if (m.modelId === provider.defaultModel) {
        s += 15;
      }
      if (provider.id === 'gemini' && m.modelId === getSettings().ai.model) {
        s += 20;
      }
      return s;
    };
    return score(b) - score(a);
  });

  return eligible[0] ?? null;
}

export function resolveRoutingPlan(input?: {
  taskType?: RoutingTaskType;
  mode?: 'auto' | 'manual';
  preferredProviderId?: string | null;
  preferredModelId?: string | null;
  preferredKeyId?: string | null;
  requiresTools?: boolean;
  requiresStreaming?: boolean;
  requiresVision?: boolean;
}): {
  config: ProviderRouteConfig;
  candidates: RoutingCandidate[];
  preview: RouteDecisionPreview;
} {
  ensureRoutesSeeded();
  ensureInitialModelsSeeded();

  const taskType: RoutingTaskType = input?.taskType ?? 'general';
  const config = getRouteConfig(taskType);
  const mode = input?.mode ?? config.mode;
  const preferredProviderId =
    input?.preferredProviderId !== undefined
      ? input.preferredProviderId
      : config.preferredProviderId;
  const preferredModelId =
    input?.preferredModelId !== undefined ? input.preferredModelId : config.preferredModelId;
  const preferredKeyId =
    input?.preferredKeyId !== undefined ? input.preferredKeyId : config.preferredKeyId;

  const allProviders = listProviders();
  const enabledProviders = allProviders.filter((p) => p.enabled);
  const allModels = listModels();

  const candidates: RoutingCandidate[] = [];
  const excludedMap = new Map<string, { providerId: string; providerName: string; reason: string }>();
  const markExcluded = (provider: ProviderDefinition, reason: string) => {
    if (!excludedMap.has(provider.id)) {
      excludedMap.set(provider.id, {
        providerId: provider.id,
        providerName: provider.name,
        reason,
      });
    }
  };

  for (const p of allProviders) {
    if (!p.enabled) {
      markExcluded(p, 'Provider disabled by operator');
    }
  }

  const pushProviderCandidates = (
    provider: ProviderDefinition,
    explicitModelId: string | null,
    explicitKeyId: string | null,
    reasonPrefix: string,
    isManualExplicit = false
  ) => {
    if (!provider.enabled) {
      markExcluded(provider, 'Provider disabled by operator');
      return;
    }
    if (isProviderInRateLimitCooldown(provider.id)) {
      markExcluded(provider, 'Rate-limit cooldown active (HTTP 429 backoff)');
      return;
    }
    if (provider.healthStatus === 'unavailable' && provider.isLocal) {
      markExcluded(provider, `Local server unreachable at ${provider.baseUrl}`);
      return;
    }

    const creds = getCredentialsForProvider(provider, explicitKeyId);
    if (creds.length === 0) {
      markExcluded(provider, 'Credentials missing (configure API key in Vault)');
      return;
    }

    const providerModels = allModels.filter((m) => m.providerId === provider.id);
    const chosenModel = selectModelForProvider(provider, providerModels, {
      taskType,
      costPreference: config.costPreference,
      requiresTools: input?.requiresTools,
      requiresStreaming: input?.requiresStreaming,
      requiresVision: input?.requiresVision,
      preferredModelId: explicitModelId,
    });
    if (!chosenModel) {
      markExcluded(
        provider,
        `No eligible model supports required task "${taskType}" or capability constraints`
      );
      return;
    }

    if (input?.requiresTools && !chosenModel.supportsToolCalling && !isManualExplicit) {
      markExcluded(
        provider,
        `Selected model "${chosenModel.modelId}" does not support tool calling`
      );
      return;
    }

    for (const cred of creds) {
      candidates.push({
        provider,
        modelId: chosenModel.modelId,
        modelDisplayName: chosenModel.displayName,
        freeTierStatus: chosenModel.freeTierStatus,
        supportsStreaming: chosenModel.supportsStreaming && provider.supportsStreaming,
        supportsToolCalling: chosenModel.supportsToolCalling && provider.supportsToolCalling,
        credential: cred,
        reason: reasonPrefix,
      });
    }
  };

  // 1. Explicit manual or route-preferred provider goes first
  if (preferredProviderId) {
    const target = allProviders.find((p) => p.id === preferredProviderId);
    if (target) {
      pushProviderCandidates(
        target,
        preferredModelId ?? null,
        preferredKeyId ?? null,
        mode === 'manual' ? 'Manual override selection' : 'Configured route preference',
        mode === 'manual'
      );
    }
  } else if (mode === 'manual' && preferredModelId) {
    const matched = allModels.find((m) => m.modelId === preferredModelId);
    if (matched) {
      const target = allProviders.find((p) => p.id === matched.providerId);
      if (target) {
        pushProviderCandidates(
          target,
          preferredModelId,
          preferredKeyId ?? null,
          'Manual model match',
          true
        );
      }
    }
  }

  // 2. If manual mode with fallback disabled, do not append automatic alternatives
  const allowFallbacks = mode === 'auto' || config.fallbackEnabled;

  if (allowFallbacks) {
    const rankedProviders = [...enabledProviders]
      .filter((p) => p.id !== preferredProviderId)
      .sort((a, b) => {
        const rank = (p: ProviderDefinition) => {
          let r = 0;
          if (p.verificationStatus === 'operational' || p.healthStatus === 'healthy') r += 55;
          else if (p.verificationStatus === 'auth_successful' || p.verificationStatus === 'model_verified') r += 25;
          else if (p.healthStatus === 'degraded') r += 10;
          else if (p.healthStatus === 'rate_limited') r -= 40;

          if ((p.enabledKeyCount ?? 0) > 0 || p.hasEnvKey) r += 30;
          if (config.costPreference === 'free_first') {
            if (p.isPublicKeyless || p.isLocal) r += 28;
            if (p.id === 'openrouter' && (p.freeModelCount ?? 0) > 0) r += 26;
          }

          if (input?.requiresTools && p.supportsToolCalling) r += 25;
          if (input?.requiresStreaming && p.supportsStreaming) r += 15;

          if (p.id === 'omegatech') {
            r += taskType === 'image_generation' ? 40 : input?.requiresTools ? -10 : 12;
          }
          if (p.id === 'gemini' && (p.hasEnvKey || (p.enabledKeyCount ?? 0) > 0)) r += 35;
          if (p.id === 'openrouter' && (p.enabledKeyCount ?? 0) > 0) r += 30;
          if (p.id === 'groq' && (p.enabledKeyCount ?? 0) > 0) r += 24;
          return r;
        };
        return rank(b) - rank(a);
      });

    for (const p of rankedProviders) {
      const explicitModel =
        p.id === 'omegatech' && taskType !== 'image_generation'
          ? '/api/ai/Gpt-4-mini'
          : p.id === 'gemini'
            ? getSettings().ai.model
            : null;
      pushProviderCandidates(
        p,
        explicitModel,
        null,
        p.isPublicKeyless
          ? 'Public keyless free fallback'
          : p.id === 'gemini'
            ? 'Configured Gemini provider'
            : 'Automatic multi-provider routing'
      );
    }
  } else {
    for (const p of enabledProviders) {
      if (p.id !== preferredProviderId) {
        markExcluded(p, 'Manual mode with automatic fallback disabled');
      }
    }
  }

  // Deduplicate exact (providerId, modelId, keyId) tuples while keeping order
  const seen = new Set<string>();
  const deduped: RoutingCandidate[] = [];
  for (const c of candidates) {
    const key = `${c.provider.id}:${c.modelId}:${c.credential.keyId ?? 'none'}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(c);
    excludedMap.delete(c.provider.id);
  }

  const requiredCapabilities: string[] = [
    taskType === 'image_generation'
      ? 'image_generation'
      : taskType === 'embeddings'
        ? 'embeddings'
        : 'text_generation',
  ];
  if (input?.requiresTools) requiredCapabilities.push('tool_calling');
  if (input?.requiresStreaming) requiredCapabilities.push('streaming_preferred');
  if (input?.requiresVision) requiredCapabilities.push('vision');

  const primary = deduped[0] ?? null;
  const fallbackCandidates = deduped.slice(1, 8).map((c) => ({
    providerId: c.provider.id,
    providerName: c.provider.name,
    modelId: c.modelId,
    keyLabel: c.credential.keyLabel,
    reason: c.reason,
  }));

  const preview: RouteDecisionPreview = {
    taskType,
    requestedTaskType: taskType,
    mode,
    requiredCapabilities,
    selected: primary
      ? {
          providerId: primary.provider.id,
          providerName: primary.provider.name,
          modelId: primary.modelId,
          modelDisplayName: primary.modelDisplayName,
          keyId: primary.credential.keyId,
          keyLabel: primary.credential.keyLabel,
          reason: primary.reason,
          freeTierStatus: primary.freeTierStatus,
          supportsStreaming: primary.supportsStreaming,
          supportsToolCalling: primary.supportsToolCalling,
        }
      : null,
    candidateProviders: deduped.slice(0, 10).map((c) => ({
      providerId: c.provider.id,
      providerName: c.provider.name,
      modelId: c.modelId,
      keyLabel: c.credential.keyLabel,
      supportsStreaming: c.supportsStreaming,
      supportsToolCalling: c.supportsToolCalling,
      verificationStatus: c.provider.verificationStatus ?? 'registered',
      reason: c.reason,
    })),
    fallbackCandidates,
    excludedProviders: Array.from(excludedMap.values()),
    selectionReason: primary
      ? `${primary.reason} (${config.costPreference} policy, ${primary.provider.verificationStatus ?? 'configured'})`
      : null,
    unavailableReason: primary
      ? null
      : 'No enabled AI providers with valid credentials or reachable endpoints are available for this task.',
  };

  return { config, candidates: deduped, preview };
}

export function previewRoute(
  input?: Parameters<typeof resolveRoutingPlan>[0]
): RouteDecisionPreview {
  return resolveRoutingPlan(input).preview;
}

export { getModelRecord };
