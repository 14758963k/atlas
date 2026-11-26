import type { FunctionDeclaration, Part } from '@google/genai';
import type {
  KeyConnectionStatus,
  MessageTokenUsage,
  ProviderDefinition,
  ProviderHealthStatus,
} from '../../../shared/types.ts';

export interface ResolvedCredential {
  keyId: string | null;
  keyLabel: string;
  secret: string | null; // null for keyless / local providers
  isEnvManaged: boolean;
}

export interface NormalizedMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  toolCallId?: string;
  toolName?: string;
  toolCalls?: NormalizedToolCall[];
  rawGeminiParts?: Part[];
}

export interface NormalizedToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export interface NormalizedChatRequest {
  provider: ProviderDefinition;
  modelId: string;
  credential: ResolvedCredential;
  systemInstruction: string;
  messages: NormalizedMessage[];
  tools?: FunctionDeclaration[];
  stream: boolean;
  thinkingLevel?: 'LOW' | 'MEDIUM' | 'HIGH';
  signal?: AbortSignal;
}

export interface NormalizedChatResponse {
  text: string;
  toolCalls: NormalizedToolCall[];
  actualModelId: string;
  latencyMs: number;
  tokenUsage: MessageTokenUsage;
  rawModelParts?: Part[]; // Preserved for Gemini thought signatures
}

export interface NormalizedStreamHandlers {
  onTextDelta: (delta: string) => void;
}

export interface ProviderTestResult {
  ok: boolean;
  connectionStatus: KeyConnectionStatus;
  healthStatus: ProviderHealthStatus;
  httpStatus: number | null;
  latencyMs: number;
  message: string;
  modelAvailableCount?: number;
}

export interface DiscoveredModelPayload {
  modelId: string;
  displayName: string;
  description: string | null;
  inputModalities: string[];
  outputModalities: string[];
  contextLength: number | null;
  supportsStreaming: boolean;
  supportsToolCalling: boolean;
  supportsVision: boolean;
  supportsImageGeneration: boolean;
  supportsStructuredOutput: boolean;
  supportsEmbeddings: boolean;
  supportsReasoning: boolean;
  pricing: {
    promptPerMillionUsd: number | null;
    completionPerMillionUsd: number | null;
    currency: string;
    raw?: Record<string, unknown>;
  } | null;
  freeTierStatus: 'free' | 'paid' | 'freemium' | 'unknown';
  verifiedAt: string | null;
}

export class ProviderRequestError extends Error {
  public readonly httpStatus: number | null;
  public readonly code: string;
  public readonly retryable: boolean;

  constructor(
    message: string,
    options?: { httpStatus?: number | null; code?: string; retryable?: boolean }
  ) {
    super(message);
    this.name = 'ProviderRequestError';
    this.httpStatus = options?.httpStatus ?? null;
    this.code = options?.code ?? 'PROVIDER_ERROR';
    this.retryable = options?.retryable ?? false;
  }
}

export interface ProviderAdapter {
  testConnection(
    provider: ProviderDefinition,
    credential: ResolvedCredential
  ): Promise<ProviderTestResult>;
  discoverModels?(
    provider: ProviderDefinition,
    credential: ResolvedCredential | null
  ): Promise<DiscoveredModelPayload[]>;
  executeChat(
    request: NormalizedChatRequest,
    streamHandlers?: NormalizedStreamHandlers
  ): Promise<NormalizedChatResponse>;
}
