import type { FunctionDeclaration } from '@google/genai';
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

export function buildProviderHeaders(
  provider: ProviderDefinition,
  credential: ResolvedCredential | null
): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };

  if (provider.customHeaders) {
    for (const [k, v] of Object.entries(provider.customHeaders)) {
      headers[k] = String(v);
    }
  }

  if (credential?.secret) {
    if (provider.authType === 'x_api_key') {
      headers['x-api-key'] = credential.secret;
    } else if (provider.authType !== 'keyless') {
      headers['Authorization'] = `Bearer ${credential.secret}`;
    }
  }

  return headers;
}

export function convertFunctionDeclarationsToOpenAITools(
  declarations?: FunctionDeclaration[]
): Array<Record<string, unknown>> | undefined {
  if (!declarations || declarations.length === 0) return undefined;
  return declarations.map((fn) => ({
    type: 'function',
    function: {
      name: fn.name,
      description: fn.description || '',
      parameters: convertSchemaObject(fn.parameters as unknown as Record<string, unknown> | undefined),
    },
  }));
}

function convertSchemaObject(schema?: Record<string, unknown>): Record<string, unknown> {
  if (!schema) {
    return { type: 'object', properties: {} };
  }
  const cloned: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(schema)) {
    if (key === 'type' && typeof val === 'string') {
      cloned.type = val.toLowerCase();
    } else if (key === 'properties' && val && typeof val === 'object') {
      const props: Record<string, unknown> = {};
      for (const [propName, propVal] of Object.entries(val as Record<string, unknown>)) {
        props[propName] =
          propVal && typeof propVal === 'object'
            ? convertSchemaObject(propVal as Record<string, unknown>)
            : propVal;
      }
      cloned.properties = props;
    } else if (key === 'items' && val && typeof val === 'object') {
      cloned.items = convertSchemaObject(val as Record<string, unknown>);
    } else {
      cloned[key] = val;
    }
  }
  return cloned;
}

export function joinEndpoint(baseUrl: string, pathSuffix: string): string {
  const base = baseUrl.replace(/\/+$/, '');
  const path = pathSuffix.startsWith('/') ? pathSuffix : `/${pathSuffix}`;
  if (base.endsWith(path)) return base;
  return `${base}${path}`;
}

export async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 30000,
  externalSignal?: AbortSignal
): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(new Error('Request timed out')), timeoutMs);

  const onExternalAbort = () => controller.abort(externalSignal?.reason);
  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timeout);
      throw new DOMException('Aborted', 'AbortError');
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
    });
  } catch (err) {
    if ((err as Error).name === 'AbortError' && externalSignal?.aborted) {
      throw err;
    }
    throw new ProviderRequestError(
      err instanceof Error ? `Network error: ${err.message}` : 'Network timeout or connection error.',
      { httpStatus: 504, code: 'NETWORK_ERROR', retryable: true }
    );
  } finally {
    clearTimeout(timeout);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

export function classifyHttpError(status: number, bodyText: string, providerName: string): ProviderRequestError {
  let detail = '';
  try {
    const parsed = JSON.parse(bodyText) as {
      error?: { message?: string } | string;
      message?: string;
    };
    if (typeof parsed.error === 'string') detail = parsed.error;
    else if (parsed.error?.message) detail = parsed.error.message;
    else if (parsed.message) detail = parsed.message;
  } catch {
    detail = bodyText.slice(0, 240);
  }

  if (status === 401) {
    return new ProviderRequestError(
      `${providerName} rejected the credential (HTTP 401): ${detail || 'Unauthorized'}`,
      { httpStatus: 401, code: 'INVALID_CREDENTIALS', retryable: false }
    );
  }
  if (status === 403) {
    return new ProviderRequestError(
      `${providerName} denied access (HTTP 403): ${detail || 'Forbidden'}`,
      { httpStatus: 403, code: 'PERMISSION_DENIED', retryable: false }
    );
  }
  if (status === 429) {
    return new ProviderRequestError(
      `${providerName} rate limit exceeded (HTTP 429): ${detail || 'Too Many Requests'}`,
      { httpStatus: 429, code: 'RATE_LIMITED', retryable: true }
    );
  }
  if (status === 404) {
    return new ProviderRequestError(
      `${providerName} model or endpoint not found (HTTP 404): ${detail || 'Not Found'}`,
      { httpStatus: 404, code: 'MODEL_NOT_FOUND', retryable: false }
    );
  }
  return new ProviderRequestError(
    `${providerName} returned HTTP ${status}: ${detail || 'Provider error'}`,
    { httpStatus: status, code: 'HTTP_ERROR', retryable: status >= 500 }
  );
}

export const openAICompatibleAdapter: ProviderAdapter = {
  async testConnection(
    provider: ProviderDefinition,
    credential: ResolvedCredential
  ): Promise<ProviderTestResult> {
    if (
      provider.authType !== 'keyless' &&
      provider.authType !== 'none_optional' &&
      !credential.secret
    ) {
      return {
        ok: false,
        connectionStatus: 'invalid',
        healthStatus: 'unconfigured',
        httpStatus: 401,
        latencyMs: 0,
        message: `No API key configured for ${provider.name}.`,
      };
    }

    const started = performance.now();
    const headers = buildProviderHeaders(provider, credential);

    try {
      if (provider.supportsDiscovery) {
        const modelsUrl = joinEndpoint(provider.baseUrl, '/models');
        const res = await fetchWithTimeout(modelsUrl, { method: 'GET', headers }, 12000);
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
          const parsed = JSON.parse(bodyText) as { data?: unknown[] };
          if (Array.isArray(parsed.data)) modelCount = parsed.data.length;
        } catch {
          modelCount = 0;
        }

        return {
          ok: true,
          connectionStatus: 'connected',
          healthStatus: 'healthy',
          httpStatus: res.status,
          latencyMs,
          message: `Connected to ${provider.name} (${modelCount} models reported).`,
          modelAvailableCount: modelCount,
        };
      }

      // Providers without /models (e.g. Perplexity, AI21, Z.ai): run minimal authenticated chat check
      const chatUrl = joinEndpoint(provider.baseUrl, provider.apiEndpoint || '/chat/completions');
      const res = await fetchWithTimeout(
        chatUrl,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            model: provider.defaultModel || 'gpt-4o-mini',
            messages: [{ role: 'user', content: 'ping' }],
            max_tokens: 1,
          }),
        },
        15000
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

      return {
        ok: true,
        connectionStatus: 'connected',
        healthStatus: 'healthy',
        httpStatus: res.status,
        latencyMs,
        message: `Authenticated with ${provider.name} chat endpoint.`,
      };
    } catch (err) {
      const latencyMs = Math.max(1, Math.round(performance.now() - started));
      return {
        ok: false,
        connectionStatus: 'error',
        healthStatus: 'unavailable',
        httpStatus: err instanceof ProviderRequestError ? err.httpStatus : null,
        latencyMs,
        message: err instanceof Error ? err.message : 'Connection test failed.',
      };
    }
  },

  async discoverModels(
    provider: ProviderDefinition,
    credential: ResolvedCredential | null
  ): Promise<DiscoveredModelPayload[]> {
    if (!provider.supportsDiscovery) return [];
    if (
      provider.authType !== 'keyless' &&
      provider.authType !== 'none_optional' &&
      !credential?.secret
    ) {
      return [];
    }

    const headers = buildProviderHeaders(provider, credential);
    const modelsUrl = joinEndpoint(provider.baseUrl, '/models');
    const res = await fetchWithTimeout(modelsUrl, { method: 'GET', headers }, 15000);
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
        max_context_length?: number;
      }>;
    };

    const now = new Date().toISOString();
    const list = Array.isArray(parsed.data) ? parsed.data : [];
    return list
      .filter((item) => typeof item.id === 'string' && item.id.trim().length > 0)
      .slice(0, 200)
      .map((item) => {
        const lower = item.id.toLowerCase();
        const isEmbedding = lower.includes('embed');
        const isImageGen = lower.includes('dall-e') || lower.includes('imagen') || lower.includes('flux');
        const isReasoning = lower.includes('r1') || lower.includes('reasoner') || lower.startsWith('o1') || lower.startsWith('o3');
        const isVision = lower.includes('vision') || lower.includes('4o') || lower.includes('vl');
        return {
          modelId: item.id,
          displayName: item.name || item.id,
          description: item.description || null,
          inputModalities: isVision ? ['text', 'image'] : ['text'],
          outputModalities: isImageGen ? ['image'] : ['text'],
          contextLength: item.context_length ?? item.max_context_length ?? null,
          supportsStreaming: provider.supportsStreaming,
          supportsToolCalling: provider.supportsToolCalling && !isEmbedding && !isImageGen,
          supportsVision: isVision,
          supportsImageGeneration: isImageGen,
          supportsStructuredOutput: !isEmbedding && !isImageGen,
          supportsEmbeddings: isEmbedding,
          supportsReasoning: isReasoning,
          pricing: null,
          freeTierStatus: provider.isLocal ? 'free' : 'unknown',
          verifiedAt: now,
        };
      });
  },

  async executeChat(
    request: NormalizedChatRequest,
    streamHandlers?: NormalizedStreamHandlers
  ): Promise<NormalizedChatResponse> {
    const { provider, credential } = request;
    if (
      provider.authType !== 'keyless' &&
      provider.authType !== 'none_optional' &&
      !credential.secret
    ) {
      throw new ProviderRequestError(`No API key configured for ${provider.name}.`, {
        httpStatus: 401,
        code: 'MISSING_API_KEY',
        retryable: false,
      });
    }

    const headers = buildProviderHeaders(provider, credential);
    const endpointUrl = joinEndpoint(
      provider.baseUrl,
      provider.apiEndpoint || '/chat/completions'
    );

    const openAiMessages: Array<Record<string, unknown>> = [];
    if (request.systemInstruction && request.systemInstruction.trim().length > 0) {
      openAiMessages.push({
        role: 'system',
        content: request.systemInstruction,
      });
    }

    for (const msg of request.messages) {
      if (msg.role === 'system') continue;
      if (msg.role === 'tool') {
        openAiMessages.push({
          role: 'tool',
          tool_call_id: msg.toolCallId || 'call_1',
          content: msg.content,
        });
      } else if (msg.role === 'assistant' && msg.toolCalls && msg.toolCalls.length > 0) {
        openAiMessages.push({
          role: 'assistant',
          content: msg.content || null,
          tool_calls: msg.toolCalls.map((tc) => ({
            id: tc.id,
            type: 'function',
            function: {
              name: tc.name,
              arguments: JSON.stringify(tc.args),
            },
          })),
        });
      } else {
        openAiMessages.push({
          role: msg.role,
          content: msg.content,
        });
      }
    }

    const tools = convertFunctionDeclarationsToOpenAITools(request.tools);
    const shouldStream = Boolean(request.stream && provider.supportsStreaming && streamHandlers);

    const payload: Record<string, unknown> = {
      model: request.modelId,
      messages: openAiMessages,
      stream: shouldStream,
    };

    if (tools && provider.supportsToolCalling) {
      payload.tools = tools;
    }

    const started = performance.now();
    const res = await fetchWithTimeout(
      endpointUrl,
      {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      },
      45000,
      request.signal
    );

    if (!res.ok) {
      const errBody = await res.text();
      throw classifyHttpError(res.status, errBody, provider.name);
    }

    if (!shouldStream || !res.body) {
      const json = (await res.json()) as {
        model?: string;
        choices?: Array<{
          message?: {
            content?: string | null;
            tool_calls?: Array<{
              id?: string;
              function?: { name?: string; arguments?: string };
            }>;
          };
        }>;
        usage?: {
          prompt_tokens?: number;
          completion_tokens?: number;
          total_tokens?: number;
        };
      };

      const choice = json.choices?.[0]?.message;
      const text = choice?.content || '';
      if (text && streamHandlers) {
        streamHandlers.onTextDelta(text);
      }

      const toolCalls: NormalizedToolCall[] = (choice?.tool_calls ?? []).map((tc, idx) => {
        let args: Record<string, unknown> = {};
        if (tc.function?.arguments) {
          try {
            args = JSON.parse(tc.function.arguments) as Record<string, unknown>;
          } catch {
            args = {};
          }
        }
        return {
          id: tc.id || `call_${idx + 1}`,
          name: tc.function?.name || '',
          args,
        };
      });

      const latencyMs = Math.max(1, Math.round(performance.now() - started));
      return {
        text,
        toolCalls,
        actualModelId: json.model || request.modelId,
        latencyMs,
        tokenUsage: {
          promptTokens: json.usage?.prompt_tokens ?? null,
          completionTokens: json.usage?.completion_tokens ?? null,
          totalTokens: json.usage?.total_tokens ?? null,
          reported: Boolean(json.usage),
        },
      };
    }

    // Parse OpenAI-compatible SSE stream
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let fullText = '';
    let actualModelId = request.modelId;
    let promptTokens: number | null = null;
    let completionTokens: number | null = null;
    let totalTokens: number | null = null;

    const toolCallAccum = new Map<
      number,
      { id: string; name: string; argumentsText: string }
    >();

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
          const parsed = JSON.parse(dataStr) as {
            model?: string;
            choices?: Array<{
              delta?: {
                content?: string | null;
                tool_calls?: Array<{
                  index?: number;
                  id?: string;
                  function?: { name?: string; arguments?: string };
                }>;
              };
            }>;
            usage?: {
              prompt_tokens?: number;
              completion_tokens?: number;
              total_tokens?: number;
            };
          };

          if (parsed.model) {
            actualModelId = parsed.model;
          }

          if (parsed.usage) {
            promptTokens = parsed.usage.prompt_tokens ?? promptTokens;
            completionTokens = parsed.usage.completion_tokens ?? completionTokens;
            totalTokens = parsed.usage.total_tokens ?? totalTokens;
          }

          const delta = parsed.choices?.[0]?.delta;
          if (delta?.content) {
            fullText += delta.content;
            streamHandlers?.onTextDelta(delta.content);
          }

          if (Array.isArray(delta?.tool_calls)) {
            for (const tc of delta.tool_calls) {
              const index = tc.index ?? 0;
              const existing = toolCallAccum.get(index) ?? {
                id: tc.id || `call_${index + 1}`,
                name: '',
                argumentsText: '',
              };
              if (tc.id) existing.id = tc.id;
              if (tc.function?.name) existing.name += tc.function.name;
              if (tc.function?.arguments) existing.argumentsText += tc.function.arguments;
              toolCallAccum.set(index, existing);
            }
          }
        } catch {
          // Skip malformed SSE line
        }
      }
    }

    const toolCalls: NormalizedToolCall[] = [];
    for (const [, tc] of Array.from(toolCallAccum.entries()).sort((a, b) => a[0] - b[0])) {
      let args: Record<string, unknown> = {};
      if (tc.argumentsText) {
        try {
          args = JSON.parse(tc.argumentsText) as Record<string, unknown>;
        } catch {
          args = {};
        }
      }
      if (tc.name) {
        toolCalls.push({ id: tc.id, name: tc.name, args });
      }
    }

    const latencyMs = Math.max(1, Math.round(performance.now() - started));
    return {
      text: fullText,
      toolCalls,
      actualModelId,
      latencyMs,
      tokenUsage: {
        promptTokens,
        completionTokens,
        totalTokens,
        reported: promptTokens !== null || completionTokens !== null || totalTokens !== null,
      },
    };
  },
};
