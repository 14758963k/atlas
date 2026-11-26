import type { ProviderDefinition } from '../../../../shared/types.ts';
import {
  ProviderRequestError,
  type NormalizedChatRequest,
  type NormalizedChatResponse,
  type NormalizedStreamHandlers,
  type ProviderAdapter,
  type ProviderTestResult,
  type ResolvedCredential,
} from '../providerTypes.ts';
import {
  classifyHttpError,
  fetchWithTimeout,
  joinEndpoint,
} from './openAICompatibleAdapter.ts';

export const replicateAdapter: ProviderAdapter = {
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
        message: 'No Replicate API token configured.',
      };
    }

    const started = performance.now();
    try {
      const res = await fetchWithTimeout(
        joinEndpoint(provider.baseUrl, '/account'),
        {
          method: 'GET',
          headers: { Authorization: `Bearer ${credential.secret}` },
        },
        12000
      );
      const latencyMs = Math.max(1, Math.round(performance.now() - started));
      const bodyText = await res.text();
      if (!res.ok) {
        const classified = classifyHttpError(res.status, bodyText, provider.name);
        return {
          ok: false,
          connectionStatus: res.status === 401 ? 'invalid' : res.status === 403 ? 'permission_denied' : 'error',
          healthStatus: 'unavailable',
          httpStatus: res.status,
          latencyMs,
          message: classified.message,
        };
      }
      const parsed = JSON.parse(bodyText) as { username?: string };
      return {
        ok: true,
        connectionStatus: 'connected',
        healthStatus: 'healthy',
        httpStatus: res.status,
        latencyMs,
        message: `Authenticated with Replicate${parsed.username ? ` (@${parsed.username})` : ''}.`,
      };
    } catch (err) {
      return {
        ok: false,
        connectionStatus: 'error',
        healthStatus: 'unavailable',
        httpStatus: null,
        latencyMs: Math.max(1, Math.round(performance.now() - started)),
        message: err instanceof Error ? err.message : 'Replicate connection test failed.',
      };
    }
  },

  async executeChat(
    request: NormalizedChatRequest,
    streamHandlers?: NormalizedStreamHandlers
  ): Promise<NormalizedChatResponse> {
    if (!request.credential.secret) {
      throw new ProviderRequestError('Replicate API token is missing.', {
        httpStatus: 401,
        code: 'MISSING_API_KEY',
        retryable: false,
      });
    }

    const modelId = request.modelId || request.provider.defaultModel || 'meta/meta-llama-3-70b-instruct';
    const promptLines = request.messages
      .filter((m) => m.role !== 'system')
      .map((m) => `${m.role === 'assistant' ? 'Assistant' : 'User'}: ${m.content}`);

    const url = modelId.includes(':')
      ? joinEndpoint(request.provider.baseUrl, '/predictions')
      : joinEndpoint(request.provider.baseUrl, `/models/${modelId}/predictions`);

    const bodyPayload: Record<string, unknown> = {
      input: {
        prompt: promptLines.join('\n\n'),
        ...(request.systemInstruction ? { system_prompt: request.systemInstruction } : {}),
      },
    };
    if (modelId.includes(':')) {
      bodyPayload.version = modelId.split(':')[1];
    }

    const started = performance.now();
    const res = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${request.credential.secret}`,
          Prefer: 'wait=60',
        },
        body: JSON.stringify(bodyPayload),
      },
      65000,
      request.signal
    );

    const rawText = await res.text();
    if (!res.ok) {
      throw classifyHttpError(res.status, rawText, request.provider.name);
    }

    let prediction = JSON.parse(rawText) as {
      id: string;
      status: string;
      output?: unknown;
      error?: string | null;
      urls?: { get?: string };
    };

    let pollCount = 0;
    while (
      (prediction.status === 'starting' || prediction.status === 'processing') &&
      prediction.urls?.get &&
      pollCount < 20
    ) {
      if (request.signal?.aborted) break;
      await new Promise((r) => setTimeout(r, 1500));
      pollCount++;
      const pollRes = await fetchWithTimeout(
        prediction.urls.get,
        { headers: { Authorization: `Bearer ${request.credential.secret}` } },
        15000,
        request.signal
      );
      if (pollRes.ok) {
        prediction = (await pollRes.json()) as typeof prediction;
      }
    }

    if (prediction.status === 'failed' || prediction.error) {
      throw new ProviderRequestError(prediction.error || 'Replicate prediction failed.', {
        httpStatus: 500,
        code: 'REPLICATE_FAILED',
        retryable: false,
      });
    }

    const outputText = Array.isArray(prediction.output)
      ? prediction.output.join('')
      : typeof prediction.output === 'string'
        ? prediction.output
        : JSON.stringify(prediction.output ?? '');

    if (outputText && streamHandlers) {
      streamHandlers.onTextDelta(outputText);
    }

    return {
      text: outputText,
      toolCalls: [],
      actualModelId: modelId,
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
