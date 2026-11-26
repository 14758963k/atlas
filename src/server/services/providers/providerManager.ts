import type {
  ModelRecord,
  ProviderDefinition,
  ProviderOverviewSummary,
  ProviderVerificationResult,
  ProviderVerificationStatus,
} from '../../../shared/types.ts';
import { getDb } from '../../db/database.ts';
import { ValidationError } from '../../utils/errors.ts';
import { anthropicAdapter } from './providerAdapters/anthropicAdapter.ts';
import { cloudflareAdapter } from './providerAdapters/cloudflareAdapter.ts';
import { cohereAdapter } from './providerAdapters/cohereAdapter.ts';
import { geminiAdapter } from './providerAdapters/geminiAdapter.ts';
import { ollamaAdapter } from './providerAdapters/ollamaAdapter.ts';
import { omegaTechAdapter } from './providerAdapters/omegaTechAdapter.ts';
import { openAICompatibleAdapter } from './providerAdapters/openAICompatibleAdapter.ts';
import { openRouterAdapter } from './providerAdapters/openRouterAdapter.ts';
import { replicateAdapter } from './providerAdapters/replicateAdapter.ts';
import { recordProviderHealth } from './providerHealthService.ts';
import {
  getProviderKeyRecord,
  getVaultStatus,
  listProviderKeys,
  recordKeyHealthOutcome,
  resolveActiveCredentialsForProvider,
  resolveSpecificCredential,
} from './providerKeyVault.ts';
import {
  ensureInitialModelsSeeded,
  listModels,
  upsertDiscoveredModels,
} from './providerModelCatalog.ts';
import { getProviderById, listProviders } from './providerRegistry.ts';
import {
  ProviderRequestError,
  type ProviderAdapter,
  type ProviderTestResult,
  type ResolvedCredential,
} from './providerTypes.ts';
import { recordProviderUsage } from './providerUsageService.ts';

export function getAdapterForProvider(provider: ProviderDefinition): ProviderAdapter {
  switch (provider.adapterType) {
    case 'gemini':
      return geminiAdapter;
    case 'openrouter':
      return openRouterAdapter;
    case 'anthropic':
      return anthropicAdapter;
    case 'cohere':
      return cohereAdapter;
    case 'cloudflare':
      return cloudflareAdapter;
    case 'replicate':
      return replicateAdapter;
    case 'ollama':
      return ollamaAdapter;
    case 'omegatech_public_api':
      return omegaTechAdapter;
    case 'openai':
    case 'openai_compatible':
    default:
      return openAICompatibleAdapter;
  }
}

function classifyFailureVerificationStatus(httpStatus: number | null, message: string): ProviderVerificationStatus {
  if (httpStatus === 429) return 'rate_limited';
  if (
    httpStatus === 400 ||
    httpStatus === 401 ||
    httpStatus === 403 ||
    httpStatus === 404 ||
    message.toLowerCase().includes('account_id') ||
    message.toLowerCase().includes('no api key')
  ) {
    return 'configuration_error';
  }
  return 'unavailable';
}

export async function testProviderKeyConnection(
  providerId: string,
  keyId: string
): Promise<ProviderTestResult> {
  const provider = getProviderById(providerId);
  const keyRecord = getProviderKeyRecord(keyId);
  if (keyRecord.providerId !== providerId) {
    throw new ValidationError('Selected API key does not belong to this provider.');
  }

  const credential = resolveSpecificCredential(keyId);
  const adapter = getAdapterForProvider(provider);
  const result = await adapter.testConnection(provider, credential);

  const shouldAutoDisable = result.httpStatus === 401 && !credential.isEnvManaged;
  recordKeyHealthOutcome({
    keyId: credential.keyId,
    status: result.connectionStatus,
    success: result.ok,
    failureReason: result.ok ? null : result.message,
    autoDisable: shouldAutoDisable,
  });

  const verificationStatus: ProviderVerificationStatus = result.ok
    ? provider.supportsDiscovery
      ? 'auth_successful'
      : 'operational'
    : classifyFailureVerificationStatus(result.httpStatus, result.message);

  recordProviderHealth({
    providerId,
    keyId: credential.keyId,
    status: result.ok ? (verificationStatus === 'operational' ? 'healthy' : 'degraded') : result.healthStatus,
    verificationStatus,
    latencyMs: result.latencyMs,
    httpStatus: result.httpStatus,
    errorMessage: result.ok ? null : result.message,
  });

  if (result.ok && provider.supportsDiscovery && adapter.discoverModels) {
    try {
      const discovered = await adapter.discoverModels(provider, credential);
      if (discovered.length > 0) {
        upsertDiscoveredModels(providerId, discovered);
      }
    } catch {
      // Non-fatal if discovery fails after successful auth
    }
  }

  return result;
}

export async function testKeylessProviderConnection(
  providerId: string
): Promise<ProviderTestResult> {
  const provider = getProviderById(providerId);
  const adapter = getAdapterForProvider(provider);
  const activeCreds = resolveActiveCredentialsForProvider(providerId);
  const credential: ResolvedCredential = activeCreds[0] ?? {
    keyId: null,
    keyLabel: provider.isPublicKeyless ? 'Public Keyless' : 'Local Endpoint',
    secret: null,
    isEnvManaged: false,
  };

  const result = await adapter.testConnection(provider, credential);

  const verificationStatus: ProviderVerificationStatus = result.ok
    ? provider.supportsDiscovery
      ? 'auth_successful'
      : 'operational'
    : classifyFailureVerificationStatus(result.httpStatus, result.message);

  recordProviderHealth({
    providerId,
    keyId: credential.keyId,
    status: result.ok ? (verificationStatus === 'operational' ? 'healthy' : 'degraded') : result.healthStatus,
    verificationStatus,
    latencyMs: result.latencyMs,
    httpStatus: result.httpStatus,
    errorMessage: result.ok ? null : result.message,
  });

  if (result.ok && provider.supportsDiscovery && adapter.discoverModels) {
    try {
      const discovered = await adapter.discoverModels(provider, credential);
      if (discovered.length > 0) {
        upsertDiscoveredModels(providerId, discovered);
      }
    } catch {
      // Non-fatal
    }
  }

  return result;
}

export async function verifyProviderConnection(
  providerId: string,
  options?: { keyId?: string | null; modelId?: string | null }
): Promise<ProviderVerificationResult> {
  const provider = getProviderById(providerId);
  const adapter = getAdapterForProvider(provider);
  const testedAt = new Date().toISOString();
  const started = performance.now();

  const requiresCredential = provider.authType !== 'keyless' && provider.authType !== 'none_optional';
  const activeCreds = options?.keyId
    ? [resolveSpecificCredential(options.keyId)]
    : resolveActiveCredentialsForProvider(providerId);

  if (requiresCredential && activeCreds.length === 0) {
    const msg = `Credentials missing for ${provider.name}. Add a valid API key in the vault before verifying.`;
    recordProviderHealth({
      providerId,
      status: 'unconfigured',
      verificationStatus: 'credentials_missing',
      errorMessage: msg,
    });
    return {
      providerId,
      providerName: provider.name,
      verificationStatus: 'credentials_missing',
      healthStatus: 'unconfigured',
      authOk: false,
      modelVerified: false,
      operational: false,
      verifiedModelId: null,
      httpStatus: null,
      latencyMs: Math.max(1, Math.round(performance.now() - started)),
      responsePreview: null,
      message: msg,
      testedAt,
    };
  }

  const credential: ResolvedCredential = activeCreds[0] ?? {
    keyId: null,
    keyLabel: provider.isPublicKeyless ? 'Public Keyless' : 'Local Endpoint',
    secret: null,
    isEnvManaged: false,
  };

  // Step 1: Real authentication / reachability check
  const authResult = await adapter.testConnection(provider, credential);
  if (!authResult.ok) {
    const vStatus = classifyFailureVerificationStatus(authResult.httpStatus, authResult.message);
    recordKeyHealthOutcome({
      keyId: credential.keyId,
      status: authResult.connectionStatus,
      success: false,
      failureReason: authResult.message,
      autoDisable: authResult.httpStatus === 401 && !credential.isEnvManaged,
    });
    recordProviderHealth({
      providerId,
      keyId: credential.keyId,
      status: vStatus === 'rate_limited' ? 'rate_limited' : 'unavailable',
      verificationStatus: vStatus,
      latencyMs: authResult.latencyMs,
      httpStatus: authResult.httpStatus,
      errorMessage: authResult.message,
    });
    return {
      providerId,
      providerName: provider.name,
      verificationStatus: vStatus,
      healthStatus: vStatus === 'rate_limited' ? 'rate_limited' : 'unavailable',
      authOk: false,
      modelVerified: false,
      operational: false,
      verifiedModelId: null,
      httpStatus: authResult.httpStatus,
      latencyMs: authResult.latencyMs,
      responsePreview: null,
      message: authResult.message,
      testedAt,
    };
  }

  // Step 2: Model discovery / selection check
  let targetModelId =
    options?.modelId ||
    (provider.id === 'omegatech' ? '/api/ai/Gpt-4-mini' : provider.defaultModel);
  let modelVerified = false;

  if (provider.supportsDiscovery && adapter.discoverModels) {
    try {
      const discovered = await adapter.discoverModels(provider, credential);
      if (discovered.length > 0) {
        upsertDiscoveredModels(providerId, discovered);
        const textModels = discovered.filter(
          (m) => !m.supportsImageGeneration && !m.supportsEmbeddings
        );
        if (targetModelId && textModels.some((m) => m.modelId === targetModelId)) {
          modelVerified = true;
        } else if (textModels.length > 0) {
          targetModelId = textModels[0].modelId;
          modelVerified = true;
        }
      }
    } catch {
      // Keep fallback targetModelId if discovery had transient error
    }
  } else if (targetModelId) {
    modelVerified = true;
  }

  if (!targetModelId) {
    const msg = provider.isLocal
      ? `${provider.name} server reachable, but no local models are installed yet. ${provider.setupInstructions ?? ''}`
      : `Authenticated with ${provider.name}, but no default model is configured to verify inference.`;
    recordProviderHealth({
      providerId,
      keyId: credential.keyId,
      status: 'degraded',
      verificationStatus: 'auth_successful',
      latencyMs: authResult.latencyMs,
      httpStatus: authResult.httpStatus,
      errorMessage: msg,
    });
    return {
      providerId,
      providerName: provider.name,
      verificationStatus: 'auth_successful',
      healthStatus: 'degraded',
      authOk: true,
      modelVerified: false,
      operational: false,
      verifiedModelId: null,
      httpStatus: authResult.httpStatus,
      latencyMs: authResult.latencyMs,
      responsePreview: null,
      message: msg,
      testedAt,
    };
  }

  // Step 3: Real minimal authenticated inference verification
  try {
    const response = await adapter.executeChat({
      provider,
      modelId: targetModelId,
      credential,
      systemInstruction: 'You are a verification probe. Reply concisely.',
      messages: [{ role: 'user', content: 'Reply with OK.' }],
      stream: false,
      thinkingLevel: 'LOW',
    });

    const totalLatency = Math.max(1, Math.round(performance.now() - started));
    const verifiedModel = response.actualModelId || targetModelId;

    recordKeyHealthOutcome({
      keyId: credential.keyId,
      status: 'connected',
      success: true,
    });
    recordProviderHealth({
      providerId,
      keyId: credential.keyId,
      status: 'healthy',
      verificationStatus: 'operational',
      verifiedModelId: verifiedModel,
      latencyMs: totalLatency,
      httpStatus: 200,
    });
    recordProviderUsage({
      providerId,
      modelId: verifiedModel,
      keyId: credential.keyId,
      keyLabel: credential.keyLabel,
      status: 'success',
      latencyMs: response.latencyMs,
      tokenUsage: response.tokenUsage,
      wasFallback: false,
    });

    getDb()
      .prepare('UPDATE models SET verified_at = ? WHERE provider_id = ? AND model_id = ?')
      .run(testedAt, providerId, targetModelId);

    return {
      providerId,
      providerName: provider.name,
      verificationStatus: 'operational',
      healthStatus: 'healthy',
      authOk: true,
      modelVerified: true,
      operational: true,
      verifiedModelId: verifiedModel,
      httpStatus: 200,
      latencyMs: totalLatency,
      responsePreview: response.text.slice(0, 180),
      message: `Operational: authenticated, verified model ${verifiedModel}, and completed live inference in ${totalLatency}ms.`,
      testedAt,
    };
  } catch (err) {
    const totalLatency = Math.max(1, Math.round(performance.now() - started));
    const httpStatus = err instanceof ProviderRequestError ? err.httpStatus : null;
    const msg = err instanceof Error ? err.message : 'Inference verification failed.';
    const vStatus: ProviderVerificationStatus =
      httpStatus === 429
        ? 'rate_limited'
        : modelVerified && (httpStatus === 400 || httpStatus === 404)
          ? 'configuration_error'
          : httpStatus === 401 || httpStatus === 403
            ? 'configuration_error'
            : modelVerified
              ? 'model_verified'
              : 'unavailable';

    recordProviderHealth({
      providerId,
      keyId: credential.keyId,
      status: vStatus === 'rate_limited' ? 'rate_limited' : vStatus === 'model_verified' ? 'degraded' : 'unavailable',
      verificationStatus: vStatus,
      verifiedModelId: targetModelId,
      latencyMs: totalLatency,
      httpStatus,
      errorMessage: msg,
    });

    return {
      providerId,
      providerName: provider.name,
      verificationStatus: vStatus,
      healthStatus: vStatus === 'rate_limited' ? 'rate_limited' : vStatus === 'model_verified' ? 'degraded' : 'unavailable',
      authOk: true,
      modelVerified,
      operational: false,
      verifiedModelId: targetModelId,
      httpStatus,
      latencyMs: totalLatency,
      responsePreview: null,
      message: msg,
      testedAt,
    };
  }
}

export async function refreshProviderModels(providerId: string): Promise<{
  providerId: string;
  discoveredCount: number;
  models: ModelRecord[];
}> {
  const provider = getProviderById(providerId);
  const adapter = getAdapterForProvider(provider);

  if (!adapter.discoverModels) {
    return {
      providerId,
      discoveredCount: 0,
      models: listModels({ providerId }),
    };
  }

  const creds = resolveActiveCredentialsForProvider(providerId);
  const credential = creds[0] ?? null;
  const discovered = await adapter.discoverModels(provider, credential);
  const count = discovered.length > 0 ? upsertDiscoveredModels(providerId, discovered) : 0;

  return {
    providerId,
    discoveredCount: count,
    models: listModels({ providerId }),
  };
}

export async function refreshAllConfiguredModels(): Promise<{
  refreshedProviders: string[];
  totalModelsDiscovered: number;
  errors: Array<{ providerId: string; error: string }>;
}> {
  const providers = listProviders().filter((p) => p.enabled && p.supportsDiscovery);
  const refreshedProviders: string[] = [];
  let totalModelsDiscovered = 0;
  const errors: Array<{ providerId: string; error: string }> = [];

  for (const p of providers) {
    const creds = resolveActiveCredentialsForProvider(p.id);
    const canDiscoverWithoutKey =
      p.isPublicKeyless || p.isLocal || p.id === 'openrouter' || p.id === 'gemini';
    if (creds.length === 0 && !canDiscoverWithoutKey) {
      continue;
    }
    try {
      const res = await refreshProviderModels(p.id);
      refreshedProviders.push(p.id);
      totalModelsDiscovered += res.discoveredCount;
    } catch (err) {
      errors.push({
        providerId: p.id,
        error: err instanceof Error ? err.message : 'Discovery failed',
      });
    }
  }

  return { refreshedProviders, totalModelsDiscovered, errors };
}

export function getProviderOverview(): ProviderOverviewSummary {
  ensureInitialModelsSeeded();
  const providers = listProviders();
  const models = listModels();
  const db = getDb();

  const keyStats = db
    .prepare(
      `SELECT
        COUNT(*) AS total,
        SUM(CASE WHEN enabled = 1 THEN 1 ELSE 0 END) AS enabled_count
       FROM provider_keys`
    )
    .get() as { total: number; enabled_count: number | null };

  const envGeminiCount = process.env.GEMINI_API_KEY?.trim() ? 1 : 0;
  const routeRow = db
    .prepare(
      `SELECT preferred_provider_id, preferred_model_id
       FROM provider_routes WHERE task_type = 'general'`
    )
    .get() as { preferred_provider_id: string | null; preferred_model_id: string | null } | undefined;

  const configuredProviders = providers.filter(
    (p) =>
      p.enabled &&
      (p.isPublicKeyless ||
        p.isLocal ||
        (p.enabledKeyCount ?? 0) > 0 ||
        Boolean(p.hasEnvKey))
  );

  const connectedProviders = providers.filter((p) => p.healthStatus === 'healthy');
  const unavailableProviders = providers.filter(
    (p) => p.healthStatus === 'unavailable' || p.healthStatus === 'rate_limited'
  );

  return {
    totalProviders: providers.length,
    configuredProviders: configuredProviders.length,
    connectedProviders: connectedProviders.length,
    unavailableProviders: unavailableProviders.length,
    totalKeys: keyStats.total + envGeminiCount,
    enabledKeys: (keyStats.enabled_count ?? 0) + envGeminiCount,
    availableModels: models.length,
    freeModels: models.filter((m) => m.freeTierStatus === 'free').length,
    defaultProviderId: routeRow?.preferred_provider_id ?? (process.env.GEMINI_API_KEY ? 'gemini' : 'omegatech'),
    defaultModelId: routeRow?.preferred_model_id ?? (process.env.GEMINI_API_KEY ? 'gemini-4-hydrogen' : '/api/ai/Gpt-4-mini'),
    vaultStatus: getVaultStatus(),
    // Preserve compatibility if consumer checks keys on specific provider
  };
}

export type { ProviderTestResult };
