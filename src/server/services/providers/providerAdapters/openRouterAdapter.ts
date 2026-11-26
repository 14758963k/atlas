import type { ProviderDefinition } from '../../../../shared/types.ts';
import type {
  DiscoveredModelPayload,
  NormalizedChatRequest,
  NormalizedChatResponse,
  NormalizedStreamHandlers,
  ProviderAdapter,
  ProviderTestResult,
  ResolvedCredential,
} from '../providerTypes.ts';
import {
  classifyHttpError,
  fetchWithTimeout,
  joinEndpoint,
  openAICompatibleAdapter,
} from './openAICompatibleAdapter.ts';

function withOpenRouterHeaders(provider: ProviderDefinition): ProviderDefinition {
  return {
    ...provider,
    customHeaders: {
      ...(provider.customHeaders ?? {}),
      'HTTP-Referer': process.env.APP_URL || 'http://localhost:3000',
      'X-Title': 'ATLAS AI Workspace',
    },
  };
}

export const openRouterAdapter: ProviderAdapter = {
  async testConnection(
    provider: ProviderDefinition,
    credential: ResolvedCredential
  ): Promise<ProviderTestResult> {
    if (!credential.secret) {
      return {
        ok: false,
        connectionStatus: 'invalid',
        healthStatus: 'unconfigured',
        httpStatus: 401,
        latencyMs: 0,
        message: 'No OpenRouter API key provided.',
      };
    }

    const started = performance.now();
    try {
      const keyUrl = joinEndpoint(provider.baseUrl, '/auth/key');
      const res = await fetchWithTimeout(
        keyUrl,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${credential.secret}`,
          },
        },
        12000
      );
      const latencyMs = Math.max(1, Math.round(performance.now() - started));
      const bodyText = await res.text();

      if (!res.ok) {
        const classified = classifyHttpError(res.status, bodyText, provider.name);
        return {
          ok: false,
          connectionStatus:
            res.status === 401
              ? 'invalid'
              : res.status === 403
                ? 'permission_denied'
                : res.status === 429
                  ? 'rate_limited'
                  : 'error',
          healthStatus: res.status === 429 ? 'rate_limited' : 'unavailable',
          httpStatus: res.status,
          latencyMs,
          message: classified.message,
        };
      }

      let labelSuffix = '';
      try {
        const parsed = JSON.parse(bodyText) as {
          data?: { label?: string; is_free_tier?: boolean; limit_remaining?: number | null };
        };
        if (parsed.data?.label) {
          labelSuffix = ` Key label: ${parsed.data.label}.`;
        }
      } catch {
        // Ignore parse failures
      }

      return {
        ok: true,
        connectionStatus: 'connected',
        healthStatus: 'healthy',
        httpStatus: res.status,
        latencyMs,
        message: `Authenticated with OpenRouter.${labelSuffix}`,
      };
    } catch (err) {
      const latencyMs = Math.max(1, Math.round(performance.now() - started));
      return {
        ok: false,
        connectionStatus: 'error',
        healthStatus: 'unavailable',
        httpStatus: null,
        latencyMs,
        message: err instanceof Error ? err.message : 'OpenRouter connection test failed.',
      };
    }
  },

  async discoverModels(
    provider: ProviderDefinition,
    credential: ResolvedCredential | null
  ): Promise<DiscoveredModelPayload[]> {
    // OpenRouter's /api/v1/models endpoint is public and returns real pricing & modalities
    const headers: Record<string, string> = {};
    if (credential?.secret) {
      headers['Authorization'] = `Bearer ${credential.secret}`;
    }

    const modelsUrl = joinEndpoint(provider.baseUrl, '/models');
    const res = await fetchWithTimeout(modelsUrl, { method: 'GET', headers }, 20000);
    const bodyText = await res.text();
    if (!res.ok) {
      throw classifyHttpError(res.status, bodyText, provider.name);
    }

    const parsed = JSON.parse(bodyText) as {
      data?: Array<{
        id: string;
        name?: string;
        description?: string;
        context_length?: number;
        architecture?: {
          input_modalities?: string[];
          output_modalities?: string[];
        };
        pricing?: {
          prompt?: string;
          completion?: string;
        };
        supported_parameters?: string[];
      }>;
    };

    const now = new Date().toISOString();
    const items = Array.isArray(parsed.data) ? parsed.data : [];

    const discovered: DiscoveredModelPayload[] = items.slice(0, 300).map((m) => {
      const promptCost = m.pricing?.prompt !== undefined ? Number(m.pricing.prompt) : NaN;
      const completionCost =
        m.pricing?.completion !== undefined ? Number(m.pricing.completion) : NaN;
      const isExplicitFree =
        m.id === 'openrouter/free' ||
        m.id.endsWith(':free') ||
        (Number.isFinite(promptCost) &&
          Number.isFinite(completionCost) &&
          promptCost === 0 &&
          completionCost === 0);

      const inputModalities = m.architecture?.input_modalities ?? ['text'];
      const outputModalities = m.architecture?.output_modalities ?? ['text'];
      const supportedParams = m.supported_parameters ?? [];

      return {
        modelId: m.id,
        displayName: m.name || m.id,
        description: m.description || null,
        inputModalities,
        outputModalities,
        contextLength: typeof m.context_length === 'number' ? m.context_length : null,
        supportsStreaming: true,
        supportsToolCalling:
          supportedParams.includes('tools') || m.id === 'openrouter/free',
        supportsVision: inputModalities.includes('image'),
        supportsImageGeneration: outputModalities.includes('image'),
        supportsStructuredOutput:
          supportedParams.includes('structured_outputs') ||
          supportedParams.includes('response_format'),
        supportsEmbeddings: outputModalities.includes('embeddings'),
        supportsReasoning:
          supportedParams.includes('reasoning') ||
          supportedParams.includes('include_reasoning') ||
          m.id.toLowerCase().includes('r1'),
        pricing:
          Number.isFinite(promptCost) || Number.isFinite(completionCost)
            ? {
                promptPerMillionUsd: Number.isFinite(promptCost)
                  ? Number((promptCost * 1_000_000).toFixed(4))
                  : null,
                completionPerMillionUsd: Number.isFinite(completionCost)
                  ? Number((completionCost * 1_000_000).toFixed(4))
                  : null,
                currency: 'USD',
                raw: m.pricing as Record<string, unknown>,
              }
            : null,
        freeTierStatus: isExplicitFree
          ? 'free'
          : Number.isFinite(promptCost) && promptCost > 0
            ? 'paid'
            : 'unknown',
        verifiedAt: now,
      };
    });

    // Ensure openrouter/free meta-router is present if not returned in /models
    if (!discovered.some((d) => d.modelId === 'openrouter/free')) {
      discovered.unshift({
        modelId: 'openrouter/free',
        displayName: 'OpenRouter Free Router (openrouter/free)',
        description:
          'Routes requests to currently available free models on OpenRouter. Actual selected model is reported in response metadata.',
        inputModalities: ['text', 'image'],
        outputModalities: ['text'],
        contextLength: null,
        supportsStreaming: true,
        supportsToolCalling: true,
        supportsVision: true,
        supportsImageGeneration: false,
        supportsStructuredOutput: false,
        supportsEmbeddings: false,
        supportsReasoning: false,
        pricing: {
          promptPerMillionUsd: 0,
          completionPerMillionUsd: 0,
          currency: 'USD',
        },
        freeTierStatus: 'free',
        verifiedAt: now,
      });
    }

    return discovered;
  },

  async executeChat(
    request: NormalizedChatRequest,
    streamHandlers?: NormalizedStreamHandlers
  ): Promise<NormalizedChatResponse> {
    return openAICompatibleAdapter.executeChat(
      {
        ...request,
        provider: withOpenRouterHeaders(request.provider),
      },
      streamHandlers
    );
  },
};
