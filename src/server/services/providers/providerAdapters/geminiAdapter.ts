import {
  GoogleGenAI,
  ThinkingLevel,
  type Content,
  type GenerateContentResponse,
  type Part,
} from '@google/genai';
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

function createClient(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function mapThinkingLevel(level?: 'LOW' | 'MEDIUM' | 'HIGH'): ThinkingLevel {
  if (level === 'LOW') return ThinkingLevel.LOW;
  if (level === 'MEDIUM') return ThinkingLevel.MEDIUM;
  return ThinkingLevel.HIGH;
}

function classifyGeminiError(err: unknown): ProviderRequestError {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('PERMISSION_DENIED') || raw.includes('API_KEY_INVALID')) {
    return new ProviderRequestError(
      'Gemini API key authentication failed (401/403). Verify the credential.',
      { httpStatus: 401, code: 'INVALID_CREDENTIALS', retryable: false }
    );
  }
  if (raw.includes('403')) {
    return new ProviderRequestError(
      'Gemini API permission denied (403). Check project/API enablement.',
      { httpStatus: 403, code: 'PERMISSION_DENIED', retryable: false }
    );
  }
  if (raw.includes('RESOURCE_EXHAUSTED') || raw.includes('429')) {
    return new ProviderRequestError(
      'Gemini API rate limit or quota exceeded (429).',
      { httpStatus: 429, code: 'RATE_LIMITED', retryable: true }
    );
  }
  if (raw.includes('NOT_FOUND') || raw.includes('404')) {
    return new ProviderRequestError(
      'Requested Gemini model was not found (404).',
      { httpStatus: 404, code: 'MODEL_NOT_FOUND', retryable: false }
    );
  }
  if (raw.includes('503') || raw.includes('UNAVAILABLE') || raw.includes('500')) {
    return new ProviderRequestError(
      'Gemini service is temporarily experiencing high demand (503).',
      { httpStatus: 503, code: 'UPSTREAM_UNAVAILABLE', retryable: true }
    );
  }
  return new ProviderRequestError(raw || 'Gemini API request failed.', {
    httpStatus: 500,
    code: 'GEMINI_ERROR',
    retryable: false,
  });
}

function toGeminiContents(request: NormalizedChatRequest): Content[] {
  const contents: Content[] = [];
  for (const msg of request.messages) {
    if (msg.role === 'system') continue;
    if (msg.rawGeminiParts && msg.rawGeminiParts.length > 0) {
      contents.push({
        role: msg.role === 'assistant' ? 'model' : 'user',
        parts: msg.rawGeminiParts,
      });
      continue;
    }

    if (msg.role === 'tool') {
      contents.push({
        role: 'user',
        parts: [
          {
            functionResponse: {
              id: msg.toolCallId,
              name: msg.toolName ?? 'tool',
              response: safeParseObj(msg.content),
            },
          },
        ],
      });
      continue;
    }

    if (msg.role === 'assistant' && msg.toolCalls && msg.toolCalls.length > 0) {
      const parts: Part[] = [];
      if (msg.content) parts.push({ text: msg.content });
      for (const tc of msg.toolCalls) {
        parts.push({
          functionCall: {
            id: tc.id,
            name: tc.name,
            args: tc.args,
          },
        });
      }
      contents.push({ role: 'model', parts });
      continue;
    }

    if (msg.content.trim().length > 0) {
      contents.push({
        role: msg.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: msg.content }],
      });
    }
  }
  return contents;
}

function safeParseObj(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return { result: parsed };
  } catch {
    return { result: raw };
  }
}

export const geminiAdapter: ProviderAdapter = {
  async testConnection(
    _provider: ProviderDefinition,
    credential: ResolvedCredential
  ): Promise<ProviderTestResult> {
    if (!credential.secret) {
      return {
        ok: false,
        connectionStatus: 'invalid',
        healthStatus: 'unconfigured',
        httpStatus: 401,
        latencyMs: 0,
        message: 'No Gemini API key provided.',
      };
    }

    const started = performance.now();
    try {
      const ai = createClient(credential.secret);
      const pager = await ai.models.list({ config: { pageSize: 10 } });
      let count = 0;
      for await (const _m of pager) {
        count++;
        if (count >= 10) break;
      }
      const latencyMs = Math.max(1, Math.round(performance.now() - started));
      return {
        ok: true,
        connectionStatus: 'connected',
        healthStatus: 'healthy',
        httpStatus: 200,
        latencyMs,
        message: `Authenticated with Google Gemini API (${count}+ models reachable).`,
        modelAvailableCount: count,
      };
    } catch (err) {
      const latencyMs = Math.max(1, Math.round(performance.now() - started));
      const classified = classifyGeminiError(err);
      return {
        ok: false,
        connectionStatus:
          classified.httpStatus === 401
            ? 'invalid'
            : classified.httpStatus === 403
              ? 'permission_denied'
              : classified.httpStatus === 429
                ? 'rate_limited'
                : 'error',
        healthStatus: classified.httpStatus === 429 ? 'rate_limited' : 'unavailable',
        httpStatus: classified.httpStatus,
        latencyMs,
        message: classified.message,
      };
    }
  },

  async discoverModels(
    _provider: ProviderDefinition,
    credential: ResolvedCredential | null
  ): Promise<DiscoveredModelPayload[]> {
    const now = new Date().toISOString();
    // Known verified Gemini 4 / 3.x models from SDK reference
    const baseline: DiscoveredModelPayload[] = [
      {
        modelId: 'gemini-4-hydrogen',
        displayName: 'Gemini 4 Hydrogen',
        description: 'Fast, capable default Gemini 4 model for general text and tool orchestration.',
        inputModalities: ['text', 'image'],
        outputModalities: ['text'],
        contextLength: 1000000,
        supportsStreaming: true,
        supportsToolCalling: true,
        supportsVision: true,
        supportsImageGeneration: false,
        supportsStructuredOutput: true,
        supportsEmbeddings: false,
        supportsReasoning: true,
        pricing: null,
        freeTierStatus: 'freemium',
        verifiedAt: now,
      },
      {
        modelId: 'gemini-3.1-flash-lite',
        displayName: 'Gemini 3.1 Flash Lite',
        description: 'Lightweight low-latency Gemini model.',
        inputModalities: ['text', 'image'],
        outputModalities: ['text'],
        contextLength: 1000000,
        supportsStreaming: true,
        supportsToolCalling: true,
        supportsVision: true,
        supportsImageGeneration: false,
        supportsStructuredOutput: true,
        supportsEmbeddings: false,
        supportsReasoning: false,
        pricing: null,
        freeTierStatus: 'freemium',
        verifiedAt: now,
      },
      {
        modelId: 'gemini-4-neon',
        displayName: 'Gemini 4 Neon',
        description: 'Advanced coding, math, and reasoning model (paid API key required).',
        inputModalities: ['text', 'image'],
        outputModalities: ['text'],
        contextLength: 1000000,
        supportsStreaming: true,
        supportsToolCalling: true,
        supportsVision: true,
        supportsImageGeneration: false,
        supportsStructuredOutput: true,
        supportsEmbeddings: false,
        supportsReasoning: true,
        pricing: null,
        freeTierStatus: 'paid',
        verifiedAt: now,
      },
      {
        modelId: 'gemini-4-carbon',
        displayName: 'Gemini 4 Carbon',
        description: 'Deep reasoning & architectural analysis model (paid API key required).',
        inputModalities: ['text', 'image'],
        outputModalities: ['text'],
        contextLength: 1000000,
        supportsStreaming: true,
        supportsToolCalling: true,
        supportsVision: true,
        supportsImageGeneration: false,
        supportsStructuredOutput: true,
        supportsEmbeddings: false,
        supportsReasoning: true,
        pricing: null,
        freeTierStatus: 'paid',
        verifiedAt: now,
      },
    ];

    if (!credential?.secret) {
      return baseline;
    }

    try {
      const ai = createClient(credential.secret);
      const pager = await ai.models.list({ config: { pageSize: 50 } });
      const seen = new Set(baseline.map((b) => b.modelId));
      for await (const m of pager) {
        const rawName = (m.name || '').replace(/^models\//, '');
        if (!rawName || seen.has(rawName)) continue;
        if (!rawName.startsWith('gemini-')) continue;
        // Skip deprecated Gemini 1.x / 2.0 models
        if (/^gemini-(1\.|2\.0|pro$)/.test(rawName)) continue;
        seen.add(rawName);
        baseline.push({
          modelId: rawName,
          displayName: m.displayName || rawName,
          description: m.description || null,
          inputModalities: ['text'],
          outputModalities: ['text'],
          contextLength: m.inputTokenLimit ?? null,
          supportsStreaming: true,
          supportsToolCalling: true,
          supportsVision: true,
          supportsImageGeneration: rawName.includes('image'),
          supportsStructuredOutput: true,
          supportsEmbeddings: rawName.includes('embedding'),
          supportsReasoning: rawName.includes('gemini-4') || rawName.includes('gemini-3'),
          pricing: null,
          freeTierStatus: 'unknown',
          verifiedAt: now,
        });
      }
    } catch {
      // Preserve baseline verified catalog if list API fails transiently
    }

    return baseline;
  },

  async executeChat(
    request: NormalizedChatRequest,
    streamHandlers?: NormalizedStreamHandlers
  ): Promise<NormalizedChatResponse> {
    if (!request.credential.secret) {
      throw new ProviderRequestError('Gemini API key is missing.', {
        httpStatus: 401,
        code: 'MISSING_API_KEY',
        retryable: false,
      });
    }

    const ai = createClient(request.credential.secret);
    const contents = toGeminiContents(request);
    const modelName = request.modelId || 'gemini-4-hydrogen';
    const isGemini3Or4 = modelName.startsWith('gemini-3') || modelName.startsWith('gemini-4');
    const started = performance.now();

    const config: Record<string, unknown> = {
      systemInstruction: request.systemInstruction,
      tools:
        request.tools && request.tools.length > 0
          ? [{ functionDeclarations: request.tools }]
          : undefined,
    };

    if (isGemini3Or4 && request.thinkingLevel) {
      config.thinkingConfig = { thinkingLevel: mapThinkingLevel(request.thinkingLevel) };
    }

    try {
      const rawParts: Part[] = [];
      const toolCalls: NormalizedToolCall[] = [];
      let fullText = '';
      let promptTokens: number | null = null;
      let completionTokens: number | null = null;
      let totalTokens: number | null = null;

      if (request.stream && streamHandlers) {
        const stream = await ai.models.generateContentStream({
          model: modelName,
          contents,
          config,
        });

        for await (const chunk of stream) {
          if (request.signal?.aborted) break;
          const c = chunk as GenerateContentResponse;
          const parts = c.candidates?.[0]?.content?.parts ?? [];
          for (const part of parts) {
            rawParts.push(part);
            if (part.functionCall) {
              toolCalls.push({
                id: part.functionCall.id || `call_${toolCalls.length + 1}`,
                name: part.functionCall.name || '',
                args:
                  part.functionCall.args && typeof part.functionCall.args === 'object'
                    ? (part.functionCall.args as Record<string, unknown>)
                    : {},
              });
            }
          }

          if (c.text) {
            fullText += c.text;
            streamHandlers.onTextDelta(c.text);
          }

          if (c.usageMetadata) {
            promptTokens = c.usageMetadata.promptTokenCount ?? promptTokens;
            completionTokens = c.usageMetadata.candidatesTokenCount ?? completionTokens;
            totalTokens = c.usageMetadata.totalTokenCount ?? totalTokens;
          }
        }
      } else {
        const response = await ai.models.generateContent({
          model: modelName,
          contents,
          config,
        });

        const parts = response.candidates?.[0]?.content?.parts ?? [];
        for (const part of parts) {
          rawParts.push(part);
          if (part.functionCall) {
            toolCalls.push({
              id: part.functionCall.id || `call_${toolCalls.length + 1}`,
              name: part.functionCall.name || '',
              args:
                part.functionCall.args && typeof part.functionCall.args === 'object'
                  ? (part.functionCall.args as Record<string, unknown>)
                  : {},
            });
          }
        }
        if (response.text) {
          fullText = response.text;
          streamHandlers?.onTextDelta(fullText);
        }
        if (response.usageMetadata) {
          promptTokens = response.usageMetadata.promptTokenCount ?? null;
          completionTokens = response.usageMetadata.candidatesTokenCount ?? null;
          totalTokens = response.usageMetadata.totalTokenCount ?? null;
        }
      }

      const latencyMs = Math.max(1, Math.round(performance.now() - started));
      return {
        text: fullText,
        toolCalls,
        actualModelId: modelName,
        latencyMs,
        tokenUsage: {
          promptTokens,
          completionTokens,
          totalTokens,
          reported: promptTokens !== null || completionTokens !== null || totalTokens !== null,
        },
        rawModelParts: rawParts,
      };
    } catch (err) {
      throw classifyGeminiError(err);
    }
  },
};
