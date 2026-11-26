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
import {
  classifyHttpError,
  fetchWithTimeout,
  joinEndpoint,
} from './openAICompatibleAdapter.ts';

function convertSchemaForAnthropic(schema?: Record<string, unknown>): Record<string, unknown> {
  if (!schema) return { type: 'object', properties: {} };
  const cloned: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(schema)) {
    if (k === 'type' && typeof v === 'string') {
      cloned.type = v.toLowerCase();
    } else if (k === 'properties' && v && typeof v === 'object') {
      const props: Record<string, unknown> = {};
      for (const [pn, pv] of Object.entries(v as Record<string, unknown>)) {
        props[pn] =
          pv && typeof pv === 'object'
            ? convertSchemaForAnthropic(pv as Record<string, unknown>)
            : pv;
      }
      cloned.properties = props;
    } else if (k === 'items' && v && typeof v === 'object') {
      cloned.items = convertSchemaForAnthropic(v as Record<string, unknown>);
    } else {
      cloned[k] = v;
    }
  }
  return cloned;
}

function toAnthropicTools(declarations?: FunctionDeclaration[]): Array<Record<string, unknown>> | undefined {
  if (!declarations || declarations.length === 0) return undefined;
  return declarations.map((fn) => ({
    name: fn.name,
    description: fn.description || '',
    input_schema: convertSchemaForAnthropic(fn.parameters as unknown as Record<string, unknown> | undefined),
  }));
}

function toAnthropicMessages(request: NormalizedChatRequest): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];

  for (const msg of request.messages) {
    if (msg.role === 'system') continue;

    if (msg.role === 'tool') {
      const block = {
        type: 'tool_result',
        tool_use_id: msg.toolCallId || 'tool_1',
        content: msg.content,
      };
      const prev = out[out.length - 1];
      if (prev && prev.role === 'user' && Array.isArray(prev.content)) {
        (prev.content as Array<Record<string, unknown>>).push(block);
      } else {
        out.push({ role: 'user', content: [block] });
      }
      continue;
    }

    if (msg.role === 'assistant' && msg.toolCalls && msg.toolCalls.length > 0) {
      const blocks: Array<Record<string, unknown>> = [];
      if (msg.content.trim().length > 0) {
        blocks.push({ type: 'text', text: msg.content });
      }
      for (const tc of msg.toolCalls) {
        blocks.push({
          type: 'tool_use',
          id: tc.id,
          name: tc.name,
          input: tc.args,
        });
      }
      out.push({ role: 'assistant', content: blocks });
      continue;
    }

    if (msg.content.trim().length > 0) {
      out.push({
        role: msg.role === 'assistant' ? 'assistant' : 'user',
        content: msg.content,
      });
    }
  }

  return out;
}

export const anthropicAdapter: ProviderAdapter = {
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
        message: 'No Anthropic API key configured.',
      };
    }

    const started = performance.now();
    try {
      const url = joinEndpoint(provider.baseUrl, '/models');
      const res = await fetchWithTimeout(
        url,
        {
          method: 'GET',
          headers: {
            'x-api-key': credential.secret,
            'anthropic-version': '2023-06-01',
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
        message: `Authenticated with Anthropic API (${modelCount} models reported).`,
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
        message: err instanceof Error ? err.message : 'Anthropic connection test failed.',
      };
    }
  },

  async discoverModels(
    provider: ProviderDefinition,
    credential: ResolvedCredential | null
  ): Promise<DiscoveredModelPayload[]> {
    if (!credential?.secret) return [];

    const url = joinEndpoint(provider.baseUrl, '/models');
    const res = await fetchWithTimeout(
      url,
      {
        method: 'GET',
        headers: {
          'x-api-key': credential.secret,
          'anthropic-version': '2023-06-01',
        },
      },
      15000
    );
    const bodyText = await res.text();
    if (!res.ok) {
      throw classifyHttpError(res.status, bodyText, provider.name);
    }

    const parsed = JSON.parse(bodyText) as {
      data?: Array<{ id: string; display_name?: string }>;
    };
    const now = new Date().toISOString();
    const list = Array.isArray(parsed.data) ? parsed.data : [];

    return list.map((m) => ({
      modelId: m.id,
      displayName: m.display_name || m.id,
      description: null,
      inputModalities: ['text', 'image'],
      outputModalities: ['text'],
      contextLength: 200000,
      supportsStreaming: true,
      supportsToolCalling: true,
      supportsVision: true,
      supportsImageGeneration: false,
      supportsStructuredOutput: true,
      supportsEmbeddings: false,
      supportsReasoning: m.id.includes('sonnet-4') || m.id.includes('opus-4') || m.id.includes('3-7'),
      pricing: null,
      freeTierStatus: 'paid',
      verifiedAt: now,
    }));
  },

  async executeChat(
    request: NormalizedChatRequest,
    streamHandlers?: NormalizedStreamHandlers
  ): Promise<NormalizedChatResponse> {
    if (!request.credential.secret) {
      throw new ProviderRequestError('Anthropic API key is missing.', {
        httpStatus: 401,
        code: 'MISSING_API_KEY',
        retryable: false,
      });
    }

    const endpointUrl = joinEndpoint(
      request.provider.baseUrl,
      request.provider.apiEndpoint || '/messages'
    );
    const shouldStream = Boolean(request.stream && request.provider.supportsStreaming && streamHandlers);
    const tools = toAnthropicTools(request.tools);

    const payload: Record<string, unknown> = {
      model: request.modelId || request.provider.defaultModel || 'claude-sonnet-4-20250514',
      max_tokens: 4096,
      messages: toAnthropicMessages(request),
      stream: shouldStream,
    };

    if (request.systemInstruction && request.systemInstruction.trim().length > 0) {
      payload.system = request.systemInstruction;
    }
    if (tools) {
      payload.tools = tools;
    }

    const started = performance.now();
    const res = await fetchWithTimeout(
      endpointUrl,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': request.credential.secret,
          'anthropic-version': '2023-06-01',
          ...(request.provider.customHeaders ?? {}),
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
        model?: string;
        content?: Array<{
          type: string;
          text?: string;
          id?: string;
          name?: string;
          input?: Record<string, unknown>;
        }>;
        usage?: { input_tokens?: number; output_tokens?: number };
      };

      const blocks = Array.isArray(json.content) ? json.content : [];
      const text = blocks
        .filter((b) => b.type === 'text' && typeof b.text === 'string')
        .map((b) => b.text!)
        .join('');
      if (text && streamHandlers) streamHandlers.onTextDelta(text);

      const toolCalls: NormalizedToolCall[] = blocks
        .filter((b) => b.type === 'tool_use' && b.name)
        .map((b, idx) => ({
          id: b.id || `toolu_${idx + 1}`,
          name: b.name!,
          args: b.input ?? {},
        }));

      const promptTokens = json.usage?.input_tokens ?? null;
      const completionTokens = json.usage?.output_tokens ?? null;
      const totalTokens =
        promptTokens !== null && completionTokens !== null
          ? promptTokens + completionTokens
          : null;

      return {
        text,
        toolCalls,
        actualModelId: json.model || (payload.model as string),
        latencyMs: Math.max(1, Math.round(performance.now() - started)),
        tokenUsage: {
          promptTokens,
          completionTokens,
          totalTokens,
          reported: promptTokens !== null || completionTokens !== null,
        },
      };
    }

    // Native Anthropic SSE stream parsing
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let fullText = '';
    let actualModelId = payload.model as string;
    let promptTokens: number | null = null;
    let completionTokens: number | null = null;
    const toolBlocks = new Map<number, { id: string; name: string; inputJson: string }>();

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
        if (!dataStr) continue;

        try {
          const ev = JSON.parse(dataStr) as {
            type?: string;
            index?: number;
            message?: { model?: string; usage?: { input_tokens?: number; output_tokens?: number } };
            content_block?: { type?: string; id?: string; name?: string };
            delta?: {
              type?: string;
              text?: string;
              partial_json?: string;
            };
            usage?: { output_tokens?: number };
          };

          if (ev.type === 'message_start' && ev.message) {
            if (ev.message.model) actualModelId = ev.message.model;
            if (ev.message.usage) {
              promptTokens = ev.message.usage.input_tokens ?? promptTokens;
              completionTokens = ev.message.usage.output_tokens ?? completionTokens;
            }
          } else if (
            ev.type === 'content_block_start' &&
            ev.content_block?.type === 'tool_use' &&
            typeof ev.index === 'number'
          ) {
            toolBlocks.set(ev.index, {
              id: ev.content_block.id || `toolu_${ev.index + 1}`,
              name: ev.content_block.name || '',
              inputJson: '',
            });
          } else if (ev.type === 'content_block_delta' && ev.delta) {
            if (ev.delta.type === 'text_delta' && ev.delta.text) {
              fullText += ev.delta.text;
              streamHandlers?.onTextDelta(ev.delta.text);
            } else if (
              ev.delta.type === 'input_json_delta' &&
              ev.delta.partial_json &&
              typeof ev.index === 'number'
            ) {
              const block = toolBlocks.get(ev.index);
              if (block) block.inputJson += ev.delta.partial_json;
            }
          } else if (ev.type === 'message_delta' && ev.usage?.output_tokens !== undefined) {
            completionTokens = ev.usage.output_tokens;
          }
        } catch {
          // Skip malformed SSE event
        }
      }
    }

    const toolCalls: NormalizedToolCall[] = [];
    for (const [, block] of Array.from(toolBlocks.entries()).sort((a, b) => a[0] - b[0])) {
      let args: Record<string, unknown> = {};
      if (block.inputJson) {
        try {
          args = JSON.parse(block.inputJson) as Record<string, unknown>;
        } catch {
          args = {};
        }
      }
      if (block.name) {
        toolCalls.push({ id: block.id, name: block.name, args });
      }
    }

    const totalTokens =
      promptTokens !== null && completionTokens !== null
        ? promptTokens + completionTokens
        : null;

    return {
      text: fullText,
      toolCalls,
      actualModelId,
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
