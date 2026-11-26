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

export const ollamaAdapter: ProviderAdapter = {
  async testConnection(
    provider: ProviderDefinition,
    _credential: ResolvedCredential
  ): Promise<ProviderTestResult> {
    const started = performance.now();
    try {
      const tagsUrl = joinEndpoint(provider.baseUrl, '/api/tags');
      const res = await fetchWithTimeout(tagsUrl, { method: 'GET' }, 5000);
      const latencyMs = Math.max(1, Math.round(performance.now() - started));
      const bodyText = await res.text();
      if (!res.ok) {
        const classified = classifyHttpError(res.status, bodyText, provider.name);
        return {
          ok: false,
          connectionStatus: 'error',
          healthStatus: 'unavailable',
          httpStatus: res.status,
          latencyMs,
          message: classified.message,
        };
      }

      const parsed = JSON.parse(bodyText) as { models?: Array<{ name: string }> };
      const count = Array.isArray(parsed.models) ? parsed.models.length : 0;
      return {
        ok: true,
        connectionStatus: 'connected',
        healthStatus: 'healthy',
        httpStatus: res.status,
        latencyMs,
        message: `Connected to local Ollama (${count} installed models found).`,
        modelAvailableCount: count,
      };
    } catch (err) {
      return {
        ok: false,
        connectionStatus: 'error',
        healthStatus: 'unavailable',
        httpStatus: null,
        latencyMs: Math.max(1, Math.round(performance.now() - started)),
        message:
          err instanceof Error
            ? `Ollama not reachable at ${provider.baseUrl}: ${err.message}`
            : `Ollama not reachable at ${provider.baseUrl}.`,
      };
    }
  },

  async discoverModels(
    provider: ProviderDefinition,
    _credential: ResolvedCredential | null
  ): Promise<DiscoveredModelPayload[]> {
    const tagsUrl = joinEndpoint(provider.baseUrl, '/api/tags');
    const res = await fetchWithTimeout(tagsUrl, { method: 'GET' }, 5000);
    const bodyText = await res.text();
    if (!res.ok) {
      throw classifyHttpError(res.status, bodyText, provider.name);
    }

    const parsed = JSON.parse(bodyText) as {
      models?: Array<{
        name: string;
        size?: number;
        details?: { family?: string; parameter_size?: string };
      }>;
    };

    const now = new Date().toISOString();
    const list = Array.isArray(parsed.models) ? parsed.models : [];
    return list.map((m) => {
      const lower = m.name.toLowerCase();
      return {
        modelId: m.name,
        displayName: m.name,
        description: m.details?.parameter_size
          ? `Local Ollama model (${m.details.family || 'GGUF'}, ${m.details.parameter_size})`
          : 'Local Ollama model',
        inputModalities: lower.includes('llava') || lower.includes('vision') ? ['text', 'image'] : ['text'],
        outputModalities: ['text'],
        contextLength: null,
        supportsStreaming: true,
        supportsToolCalling: !lower.includes('embed'),
        supportsVision: lower.includes('llava') || lower.includes('vision'),
        supportsImageGeneration: false,
        supportsStructuredOutput: true,
        supportsEmbeddings: lower.includes('embed'),
        supportsReasoning: lower.includes('r1') || lower.includes('qwq'),
        pricing: { promptPerMillionUsd: 0, completionPerMillionUsd: 0, currency: 'USD' },
        freeTierStatus: 'free',
        verifiedAt: now,
      };
    });
  },

  async executeChat(
    request: NormalizedChatRequest,
    streamHandlers?: NormalizedStreamHandlers
  ): Promise<NormalizedChatResponse> {
    const normalizedProvider: ProviderDefinition = {
      ...request.provider,
      apiEndpoint: '/v1/chat/completions',
    };
    return openAICompatibleAdapter.executeChat(
      { ...request, provider: normalizedProvider },
      streamHandlers
    );
  },
};
