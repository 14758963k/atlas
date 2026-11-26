export type AgentId = 'core' | 'research' | 'coding' | 'system';

export interface AgentDefinition {
  id: AgentId;
  name: string;
  role: string;
  description: string;
  capabilities: string[];
  allowedTools: string[];
  preferredThinkingLevel: 'LOW' | 'MEDIUM' | 'HIGH';
  systemInstruction: string;
}

export type ConversationMode = 'answer' | 'plan' | 'tool_request' | 'tool_result';

export type MessageStatus = 'streaming' | 'complete' | 'error' | 'stopped';

export interface ToolExecutionRecord {
  id: string;
  toolName: string;
  input: Record<string, unknown>;
  status: 'pending_approval' | 'approved' | 'rejected' | 'running' | 'completed' | 'failed';
  requiresApproval: boolean;
  result: unknown | null;
  errorMessage: string | null;
  durationMs: number | null;
  conversationId: string | null;
  messageId: string | null;
  taskId: string | null;
  agentId: AgentId | string;
  createdAt: string;
  executedAt: string | null;
}

export interface MessageTokenUsage {
  promptTokens: number | null;
  completionTokens: number | null;
  totalTokens: number | null;
  reported: boolean;
}

export interface FallbackEventRecord {
  fromProviderId: string;
  fromModelId: string;
  fromKeyLabel: string | null;
  reason: string;
  httpStatus: number | null;
  toProviderId: string;
  toModelId: string;
  timestamp: string;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  agentId: AgentId;
  status: MessageStatus;
  errorMessage: string | null;
  toolExecutions: ToolExecutionRecord[];
  mode: ConversationMode;
  createdAt: string;
  providerId?: string | null;
  modelId?: string | null;
  keyLabel?: string | null;
  latencyMs?: number | null;
  tokenUsage?: MessageTokenUsage | null;
  fallbackEvents?: FallbackEventRecord[];
}

export interface Conversation {
  id: string;
  title: string;
  agentId: AgentId;
  projectId: string | null;
  createdAt: string;
  updatedAt: string;
  messageCount?: number;
  routingMode?: 'auto' | 'manual';
  preferredProviderId?: string | null;
  preferredModelId?: string | null;
  preferredKeyId?: string | null;
}

export type TaskPriority = 'low' | 'medium' | 'high' | 'critical';

export type TaskStatus =
  | 'pending'
  | 'planning'
  | 'running'
  | 'awaiting_approval'
  | 'completed'
  | 'failed';

export interface TaskRecord {
  id: string;
  title: string;
  description: string;
  priority: TaskPriority;
  status: TaskStatus;
  projectId: string | null;
  agentId: AgentId;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface TaskHistoryEntry {
  id: string;
  taskId: string;
  eventType: string;
  status: TaskStatus;
  summary: string;
  details: string | null;
  createdAt: string;
}

export type MemoryCategory =
  | 'preference'
  | 'project'
  | 'fact'
  | 'instruction'
  | 'summary';

export interface MemoryRecord {
  id: string;
  category: MemoryCategory;
  title: string;
  content: string;
  projectId: string | null;
  sourceConversationId: string | null;
  createdAt: string;
  updatedAt: string;
}

export type ProjectStatus = 'active' | 'planning' | 'paused' | 'completed' | 'archived';

export interface ProjectRecord {
  id: string;
  name: string;
  description: string;
  status: ProjectStatus;
  notes: string;
  createdAt: string;
  updatedAt: string;
  taskCount?: number;
  completedTaskCount?: number;
  memoryCount?: number;
}

export type ActivitySeverity = 'info' | 'success' | 'warning' | 'error';

export type ActivityEventType =
  | 'conversation_created'
  | 'conversation_renamed'
  | 'conversation_deleted'
  | 'task_created'
  | 'task_updated'
  | 'task_deleted'
  | 'tool_requested'
  | 'tool_executed'
  | 'tool_approved'
  | 'tool_rejected'
  | 'memory_created'
  | 'memory_updated'
  | 'memory_deleted'
  | 'project_created'
  | 'project_updated'
  | 'project_deleted'
  | 'settings_updated'
  | 'error';

export interface ActivityLogEntry {
  id: string;
  eventType: ActivityEventType;
  title: string;
  details: string | null;
  entityType: string | null;
  entityId: string | null;
  severity: ActivitySeverity;
  createdAt: string;
}

export interface ToolParameterSpec {
  name: string;
  type: 'string' | 'number' | 'boolean';
  required: boolean;
  description: string;
  defaultValue?: string;
}

export interface ToolDefinition {
  name: string;
  label: string;
  description: string;
  category: 'utility' | 'workspace_read' | 'workspace_write';
  requiresApproval: boolean;
  parameters: ToolParameterSpec[];
  enabled: boolean;
}

export interface WorkspaceFileEntry {
  name: string;
  path: string;
  type: 'file' | 'directory';
  sizeBytes: number;
  modifiedAt: string;
}

export interface AtlasSettings {
  appearance: {
    density: 'comfortable' | 'compact';
    showOperationMode: boolean;
    codeLineNumbers: boolean;
  };
  ai: {
    model: 'gemini-4-hydrogen' | 'gemini-3.1-flash-lite' | 'gemini-4-neon' | 'gemini-4-carbon';
    thinkingLevel: 'LOW' | 'MEDIUM' | 'HIGH';
    systemInstruction: string;
    streamResponses: boolean;
    includeMemoryContext: boolean;
  };
  agents: {
    defaultAgentId: AgentId;
  };
  tools: {
    requireApprovalForWrites: boolean;
    enabledTools: string[];
  };
  profile: {
    name: string;
    role: string;
    timezone: string;
  };
  localAgent: {
    endpointUrl: string;
    protocolVersion: string;
    autoReconnect: boolean;
  };
}

export interface LocalAgentCapabilityContract {
  id: 'windows_fs' | 'process_inspection' | 'approved_command' | 'desktop_automation' | 'local_model';
  name: string;
  description: string;
  permissionScope: string;
  requiresInteractiveApproval: boolean;
  supported: boolean;
}

export interface LocalAgentBridgeStatus {
  connected: boolean;
  status: 'disconnected';
  protocolVersion: string;
  endpointUrl: string;
  lastCheckedAt: string;
  message: string;
  capabilities: LocalAgentCapabilityContract[];
}

export interface DashboardSummary {
  agentStatus: 'ready' | 'missing_api_key';
  activeModel: string;
  totalConversations: number;
  totalMessages: number;
  completedTasks: number;
  pendingTasks: number;
  awaitingApprovalTools: number;
  availableTools: number;
  enabledTools: number;
  totalMemories: number;
  totalProjects: number;
  recentActivity: ActivityLogEntry[];
  recentProjects: ProjectRecord[];
  systemHealth: {
    database: { ok: boolean; label: string };
    geminiApi: { ok: boolean; label: string };
    workspace: { ok: boolean; label: string; fileCount: number };
    localBridge: { connected: boolean; label: string };
  };
}

export type AppView =
  | 'dashboard'
  | 'chat'
  | 'providers'
  | 'tasks'
  | 'projects'
  | 'memory'
  | 'tools'
  | 'activity'
  | 'settings';

export type ProviderAdapterType =
  | 'gemini'
  | 'openrouter'
  | 'openai'
  | 'anthropic'
  | 'cohere'
  | 'replicate'
  | 'cloudflare'
  | 'ollama'
  | 'openai_compatible'
  | 'omegatech_public_api';

export type ProviderAuthType =
  | 'api_key'
  | 'bearer'
  | 'x_api_key'
  | 'custom_header'
  | 'keyless'
  | 'none_optional';

export type KeyOwnerType = 'Personal' | 'Collaborator' | 'Organization' | 'Temporary';

export type KeyConnectionStatus =
  | 'untested'
  | 'connected'
  | 'invalid'
  | 'permission_denied'
  | 'rate_limited'
  | 'error'
  | 'expired';

export type ProviderHealthStatus =
  | 'healthy'
  | 'degraded'
  | 'rate_limited'
  | 'unavailable'
  | 'unconfigured';

export type ProviderVerificationStatus =
  | 'registered'
  | 'credentials_missing'
  | 'configured'
  | 'auth_successful'
  | 'model_verified'
  | 'operational'
  | 'rate_limited'
  | 'unavailable'
  | 'configuration_error';

export type FreeTierStatus = 'free' | 'paid' | 'freemium' | 'unknown';

export type RoutingTaskType =
  | 'general'
  | 'coding'
  | 'reasoning'
  | 'research'
  | 'summarization'
  | 'vision'
  | 'image_generation'
  | 'embeddings'
  | 'structured_output'
  | 'tool_calling';

export type CostPreference = 'free_first' | 'balanced' | 'quality_first';

export interface ProviderDefinition {
  id: string;
  name: string;
  adapterType: ProviderAdapterType;
  authType: ProviderAuthType;
  baseUrl: string;
  apiEndpoint: string | null;
  defaultModel: string | null;
  isCustom: boolean;
  isLocal: boolean;
  isPublicKeyless: boolean;
  supportsStreaming: boolean;
  supportsToolCalling: boolean;
  supportsDiscovery: boolean;
  customHeaders: Record<string, string> | null;
  requestFormat: 'openai' | 'anthropic' | 'gemini' | 'cohere' | 'replicate' | 'omegatech';
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
  // Computed live overview fields
  keyCount?: number;
  enabledKeyCount?: number;
  modelCount?: number;
  freeModelCount?: number;
  healthStatus?: ProviderHealthStatus;
  verificationStatus?: ProviderVerificationStatus;
  isPriority?: boolean;
  setupInstructions?: string | null;
  lastSuccessAt?: string | null;
  hasEnvKey?: boolean;
}

export interface ProviderKeyRecord {
  id: string;
  providerId: string;
  label: string;
  maskedKey: string;
  ownerType: KeyOwnerType;
  priority: number;
  enabled: boolean;
  isPreferred: boolean;
  connectionStatus: KeyConnectionStatus;
  lastTestedAt: string | null;
  lastSuccessAt: string | null;
  lastFailedAt: string | null;
  failureReason: string | null;
  expiresAt: string | null;
  notes: string | null;
  isEnvManaged?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ModelPricingInfo {
  promptPerMillionUsd: number | null;
  completionPerMillionUsd: number | null;
  currency: string;
  raw?: Record<string, unknown>;
}

export interface ModelRecord {
  id: string;
  providerId: string;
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
  pricing: ModelPricingInfo | null;
  freeTierStatus: FreeTierStatus;
  isManual: boolean;
  discoveredAt: string;
  verifiedAt: string | null;
}

export interface ProviderHealthEntry {
  id: string;
  providerId: string;
  keyId: string | null;
  status: ProviderHealthStatus;
  verificationStatus?: ProviderVerificationStatus | null;
  verifiedModelId?: string | null;
  latencyMs: number | null;
  httpStatus: number | null;
  errorMessage: string | null;
  checkedAt: string;
}

export interface ProviderVerificationResult {
  providerId: string;
  providerName: string;
  verificationStatus: ProviderVerificationStatus;
  healthStatus: ProviderHealthStatus;
  authOk: boolean;
  modelVerified: boolean;
  operational: boolean;
  verifiedModelId: string | null;
  httpStatus: number | null;
  latencyMs: number;
  responsePreview: string | null;
  message: string;
  testedAt: string;
}

export interface ProviderUsageSummary {
  providerId: string;
  providerName: string;
  requestCount: number;
  successCount: number;
  failureCount: number;
  rateLimitCount: number;
  fallbackCount: number;
  avgLatencyMs: number | null;
  totalTokensReported: number | null;
  totalCostUsdReported: number | null;
  lastUsedAt: string | null;
  lastError: string | null;
}

export interface ProviderRouteConfig {
  taskType: RoutingTaskType;
  mode: 'auto' | 'manual';
  preferredProviderId: string | null;
  preferredModelId: string | null;
  preferredKeyId: string | null;
  costPreference: CostPreference;
  fallbackEnabled: boolean;
  updatedAt: string;
}

export interface RouteDecisionPreview {
  taskType: RoutingTaskType;
  requestedTaskType: RoutingTaskType;
  mode: 'auto' | 'manual';
  requiredCapabilities: string[];
  selected: {
    providerId: string;
    providerName: string;
    modelId: string;
    modelDisplayName: string;
    keyId: string | null;
    keyLabel: string | null;
    reason: string;
    freeTierStatus: FreeTierStatus;
    supportsStreaming: boolean;
    supportsToolCalling: boolean;
  } | null;
  candidateProviders: Array<{
    providerId: string;
    providerName: string;
    modelId: string;
    keyLabel: string | null;
    supportsStreaming: boolean;
    supportsToolCalling: boolean;
    verificationStatus: ProviderVerificationStatus;
    reason: string;
  }>;
  fallbackCandidates: Array<{
    providerId: string;
    providerName: string;
    modelId: string;
    keyLabel: string | null;
    reason: string;
  }>;
  excludedProviders: Array<{
    providerId: string;
    providerName: string;
    reason: string;
  }>;
  selectionReason: string | null;
  unavailableReason: string | null;
}

export interface VaultStatus {
  configured: boolean;
  algorithm: 'AES-256-GCM';
  envVarName: 'ATLAS_VAULT_SECRET';
  source: 'env_file' | 'process_env' | 'missing';
  hasEncryptedKeys: boolean;
  lastVerifiedAt: string | null;
  message: string;
}

export interface VaultActivationResult {
  activated: boolean;
  secretOnce: string | null;
  envFilePath: string | null;
  persistedToEnvFile: boolean;
  warning: string;
  vaultStatus: VaultStatus;
}

export interface VaultVerificationResult {
  ok: boolean;
  roundtripVerified: boolean;
  storedKeysChecked: number;
  storedKeysDecrypted: number;
  message: string;
  verifiedAt: string;
}

export interface ProviderOverviewSummary {
  totalProviders: number;
  configuredProviders: number;
  connectedProviders: number;
  unavailableProviders: number;
  totalKeys: number;
  enabledKeys: number;
  availableModels: number;
  freeModels: number;
  defaultProviderId: string | null;
  defaultModelId: string | null;
  vaultStatus: VaultStatus;
}

export interface OmegaEndpointParam {
  name: string;
  type: string;
  required: boolean;
  defaultValue?: unknown;
  enumValues?: string[];
  description: string;
}

export interface OmegaEndpointRecord {
  route: string;
  name: string;
  description: string;
  category: string;
  methods: string[];
  params: OmegaEndpointParam[];
  requiresAuth: boolean;
  capabilityType: 'chat' | 'image_generation' | 'media' | 'search' | 'utility';
  isMaintenance: boolean;
  lastTestedAt: string | null;
  lastHttpStatus: number | null;
  lastLatencyMs: number | null;
  lastResponseType: string | null;
  healthStatus: 'untested' | 'operational' | 'degraded' | 'unavailable';
  discoveredAt: string;
  verifiedRequestExample?: Record<string, unknown> | null;
  responseSchemaSummary?: string | null;
}

export interface OmegaEndpointTestResult {
  id: string;
  route: string;
  method: string;
  requestParams: Record<string, unknown>;
  httpStatus: number | null;
  responseType: string | null;
  success: boolean;
  latencyMs: number;
  responsePreview: string;
  errorMessage: string | null;
  testedAt: string;
}

export interface OmegaImageGenerationResult {
  prompt: string;
  ratio: '1:1' | '16:9' | '9:16' | '4:3' | '3:4';
  model: string;
  imageUrl: string;
  shareUrl: string | null;
  bytes: number | null;
  cdnExpiresAt: string | null;
  latencyMs: number;
}

