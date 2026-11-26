import type { ProviderDefinition } from '../../../../shared/types.ts';
import {
  ProviderRequestError,
  type DiscoveredModelPayload,
  type NormalizedChatRequest,
  type NormalizedChatResponse,
  type NormalizedStreamHandlers,
  type NormalizedToolCall,
  type ProviderAdapter,
  type ProviderTestResult,
  type ResolvedCredential,
} from '../providerTypes.ts';
import {
  classifyHttpError,
  convertFunctionDeclarationsToOpenAITools,
  fetchWithTimeout,
  joinEndpoint,
} from './openAICompatibleAdapter.ts';

export const cohereAdapter: ProviderAdapter = {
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
        message: 'No Cohere API key configured.',
      };
    }

    const started = performance.now();
    try {
      const url = joinEndpoint(provider.baseUrl, '/v1/models');
      const res = await fetchWithTimeout(
        url,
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

      let modelCount = 0;
      try {
        const parsed = JSON.parse(bodyText) as { models?: unknown[] };
        if (Array.isArray(parsed.models)) modelCount = parsed.models.length;
      } catch {
        modelCount = 0;
      }

      return {
        ok: true,
        connectionStatus: 'connected',
        healthStatus: 'healthy',
        httpStatus: res.status,
        latencyMs,
        message: `Authenticated with Cohere (${modelCount} models reported).`,
        modelAvailableCount: modelCount,
      };
    } catch (err) {
      const latencyMs = Math.max(1, Math.round(performance.now() - started));
      return {
        ok: false,
        connectionStatus: 'error',
        healthStatus: 'unavailable',
        httpStatus: err instanceof ProviderRequestError ? err.httpStatus : null,
        latencyMs,
        message: err instanceof Error ? err.message : 'Cohere connection test failed.',
      };
    }
  },

  async discoverModels(
    provider: ProviderDefinition,
    credential: ResolvedCredential | null
  ): Promise<DiscoveredModelPayload[]> {
    if (!credential?.secret) return [];

    const url = joinEndpoint(provider.baseUrl, '/v1/models');
    const res = await fetchWithTimeout(
      url,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${credential.secret}`,
        },
      },
      15000
    );
    const bodyText = await res.text();
    if (!res.ok) {
      throw classifyHttpError(res.status, bodyText, provider.name);
    }

    const parsed = JSON.parse(bodyText) as {
      models?: Array<{
        name: string;
        endpoints?: string[];
        context_length?: number;
        supports_vision?: boolean;
      }>;
    };

    const now = new Date().toISOString();
    const list = Array.isArray(parsed.models) ? parsed.models : [];

    return list
      .filter((m) => !m.endpoints || m.endpoints.includes('chat') || m.endpoints.includes('embed'))
      .map((m) => {
        const isEmbedding = m.name.includes('embed') || Boolean(m.endpoints?.includes('embed') && !m.endpoints?.includes('chat'));
        return {
          modelId: m.name,
          displayName: m.name,
          description: null,
          inputModalities: m.supports_vision ? ['text', 'image'] : ['text'],
          outputModalities: ['text'],
          contextLength: m.context_length ?? null,
          supportsStreaming: !isEmbedding,
          supportsToolCalling: !isEmbedding,
          supportsVision: Boolean(m.supports_vision),
          supportsImageGeneration: false,
          supportsStructuredOutput: !isEmbedding,
          supportsEmbeddings: isEmbedding,
          supportsReasoning: m.name.includes('reasoning'),
          pricing: null,
          freeTierStatus: 'freemium',
          verifiedAt: now,
        };
      });
  },

  async executeChat(
    request: NormalizedChatRequest,
    streamHandlers?: NormalizedStreamHandlers
  ): Promise<NormalizedChatResponse> {
    if (!request.credential.secret) {
      throw new ProviderRequestError('Cohere API key is missing.', {
        httpStatus: 401,
        code: 'MISSING_API_KEY',
        retryable: false,
      });
    }

    const messages: Array<Record<string, unknown>> = [];
    if (request.systemInstruction && request.systemInstruction.trim().length > 0) {
      messages.push({ role: 'system', content: request.systemInstruction });
    }
    for (const m of request.messages) {
      if (m.role === 'system') continue;
      if (m.role === 'tool') {
        messages.push({
          role: 'tool',
          tool_call_id: m.toolCallId || 'call_1',
          content: m.content,
        });
      } else if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length > 0) {
        messages.push({
          role: 'assistant',
          tool_calls: m.toolCalls.map((tc) => ({
            id: tc.id,
            type: 'function',
            function: { name: tc.name, arguments: JSON.stringify(tc.args) },
          })),
          ...(m.content ? { content: m.content } : {}),
        });
      } else {
        messages.push({ role: m.role, content: m.content });
      }
    }

    const shouldStream = Boolean(request.stream && streamHandlers);
    const tools = convertFunctionDeclarationsToOpenAITools(request.tools);
    const model = request.modelId || request.provider.defaultModel || 'command-a-03-2025';

    const payload: Record<string, unknown> = {
      model,
      messages,
      stream: shouldStream,
    };
    if (tools) payload.tools = tools;

    const endpointUrl = joinEndpoint(request.provider.baseUrl, '/v2/chat');
    const started = performance.now();
    const res = await fetchWithTimeout(
      endpointUrl,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${request.credential.secret}`,
        },
        body: JSON.stringify(payload),
      },
      45000,
      request.signal
    );

    if (!res.ok) {
      const errBody = await res.text();
      throw classifyHttpError(res.status, errBody, request.provider.name);
    }

    if (!shouldStream || !res.body) {
      const json = (await res.json()) as {
        message?: {
          content?: Array<{ type?: string; text?: string }>;
          tool_calls?: Array<{ id?: string; function?: { name?: string; arguments?: string } }>;
        };
        usage?: { tokens?: { input_tokens?: number; output_tokens?: number } };
      };
      const text = (json.message?.content ?? [])
        .map((c) => c.text ?? '')
        .join('');
      if (text && streamHandlers) streamHandlers.onTextDelta(text);

      const toolCalls: NormalizedToolCall[] = (json.message?.tool_calls ?? []).map((tc, idx) => {
        let args: Record<string, unknown> = {};
        if (tc.function?.arguments) {
          try {
            args = JSON.parse(tc.function.arguments) as Record<string, unknown>;
          } catch {
            args = {};
          }
        }
        return { id: tc.id || `call_${idx + 1}`, name: tc.function?.name || '', args };
      });

      const promptTokens = json.usage?.tokens?.input_tokens ?? null;
      const completionTokens = json.usage?.tokens?.output_tokens ?? null;
      const totalTokens =
        promptTokens !== null && completionTokens !== null ? promptTokens + completionTokens : null;

      return {
        text,
        toolCalls,
        actualModelId: model,
        latencyMs: Math.max(1, Math.round(performance.now() - started)),
        tokenUsage: {
          promptTokens,
          completionTokens,
          totalTokens,
          reported: promptTokens !== null || completionTokens !== null,
        },
      };
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let fullText = '';
    let promptTokens: number | null = null;
    let completionTokens: number | null = null;
    const toolAccum = new Map<number, { id: string; name: string; argsJson: string }>();

    while (true) {
      if (request.signal?.aborted) break;
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith('data:')) continue;
        const dataStr = line.slice(5).trim();
        if (!dataStr || dataStr === '[DONE]') continue;

        try {
          const ev = JSON.parse(dataStr) as {
            type?: string;
            index?: number;
            delta?: {
              message?: {
                content?: { text?: string };
                tool_calls?: { id?: string; function?: { name?: string; arguments?: string } };
              };
            };
            usage?: { tokens?: { input_tokens?: number; output_tokens?: number } };
          };

          if (ev.type === 'content-delta') {
            const deltaText = ev.delta?.message?.content?.text;
            if (deltaText) {
              fullText += deltaText;
              streamHandlers?.onTextDelta(deltaText);
            }
          } else if (ev.type === 'tool-call-start' && typeof ev.index === 'number') {
            const tc = ev.delta?.message?.tool_calls;
            toolAccum.set(ev.index, {
              id: tc?.id || `call_${ev.index + 1}`,
              name: tc?.function?.name || '',
              argsJson: tc?.function?.arguments || '',
            });
          } else if (ev.type === 'tool-call-delta' && typeof ev.index === 'number') {
            const entry = toolAccum.get(ev.index);
            const frag = ev.delta?.message?.tool_calls?.function?.arguments;
            if (entry && frag) entry.argsJson += frag;
          } else if (ev.type === 'message-end' && ev.usage?.tokens) {
            promptTokens = ev.usage.tokens.input_tokens ?? promptTokens;
            completionTokens = ev.usage.tokens.output_tokens ?? completionTokens;
          }
        } catch {
          // Skip malformed SSE line
        }
      }
    }

    const toolCalls: NormalizedToolCall[] = [];
    for (const [, tc] of Array.from(toolAccum.entries()).sort((a, b) => a[0] - b[0])) {
      let args: Record<string, unknown> = {};
      if (tc.argsJson) {
        try {
          args = JSON.parse(tc.argsJson) as Record<string, unknown>;
        } catch {
          args = {};
        }
      }
      if (tc.name) toolCalls.push({ id: tc.id, name: tc.name, args });
    }

    const totalTokens =
      promptTokens !== null && completionTokens !== null ? promptTokens + completionTokens : null;

    return {
      text: fullText,
      toolCalls,
      actualModelId: model,
      latencyMs: Math.max(1, Math.round(performance.now() - started)),
      tokenUsage: {
        promptTokens,
        completionTokens,
        totalTokens,
        reported: promptTokens !== null || completionTokens !== null,
      },
    };
  },
};
