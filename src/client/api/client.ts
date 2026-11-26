import type {
  ActivityLogEntry,
  AgentDefinition,
  AgentId,
  AtlasSettings,
  ChatMessage,
  Conversation,
  CostPreference,
  DashboardSummary,
  KeyOwnerType,
  LocalAgentBridgeStatus,
  MemoryCategory,
  MemoryRecord,
  ModelRecord,
  OmegaEndpointRecord,
  OmegaEndpointTestResult,
  OmegaImageGenerationResult,
  ProjectRecord,
  ProjectStatus,
  ProviderDefinition,
  ProviderHealthEntry,
  ProviderKeyRecord,
  ProviderOverviewSummary,
  ProviderRouteConfig,
  ProviderUsageSummary,
  ProviderVerificationResult,
  RouteDecisionPreview,
  RoutingTaskType,
  TaskHistoryEntry,
  TaskPriority,
  TaskRecord,
  TaskStatus,
  ToolDefinition,
  ToolExecutionRecord,
  VaultActivationResult,
  VaultStatus,
  VaultVerificationResult,
  WorkspaceFileEntry,
} from '../../shared/types';

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });

  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  if (!res.ok) {
    const errObj = data as { error?: string; code?: string } | null;
    throw new ApiError(
      errObj?.error || `Request failed with status ${res.status}`,
      res.status,
      errObj?.code
    );
  }

  return data as T;
}

export const api = {
  getHealth: () =>
    request<{
      ok: boolean;
      service: string;
      version: string;
      geminiConfigured: boolean;
      vaultConfigured?: boolean;
      timestamp: string;
    }>('/api/health'),

  getVaultStatus: () => request<VaultStatus>('/api/vault/status'),

  activateVault: () => request<VaultActivationResult>('/api/vault/activate', { method: 'POST' }),

  verifyVault: () => request<VaultVerificationResult>('/api/vault/verify', { method: 'POST' }),

  getDashboard: () => request<DashboardSummary>('/api/dashboard'),

  listAgents: () => request<AgentDefinition[]>('/api/agents'),

  // Providers, Key Vault, Models, Routing, Health, Usage, OmegaTech
  getProviderOverview: () =>
    request<{ overview: ProviderOverviewSummary; providers: ProviderDefinition[] }>(
      '/api/providers/overview'
    ),

  listProviders: () => request<ProviderDefinition[]>('/api/providers'),

  createCustomProvider: (input: {
    name: string;
    baseUrl: string;
    apiEndpoint?: string;
    authType?: ProviderDefinition['authType'];
    apiKey?: string;
    defaultModel?: string;
    requestFormat?: 'openai' | 'anthropic' | 'gemini';
    supportsStreaming?: boolean;
    supportsDiscovery?: boolean;
    isLocal?: boolean;
    customHeaders?: Record<string, string>;
  }) =>
    request<ProviderDefinition>('/api/providers', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  updateProvider: (
    id: string,
    input: { baseUrl?: string; defaultModel?: string | null; enabled?: boolean }
  ) =>
    request<ProviderDefinition>(`/api/providers/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),

  deleteCustomProvider: (id: string) =>
    request<{ deleted: boolean }>(`/api/providers/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  testProviderConnection: (id: string) =>
    request<{
      ok: boolean;
      connectionStatus: string;
      healthStatus: string;
      httpStatus: number | null;
      latencyMs: number;
      message: string;
      modelAvailableCount?: number;
    }>(`/api/providers/${encodeURIComponent(id)}/test`, {
      method: 'POST',
    }),

  verifyProvider: (id: string, input?: { keyId?: string; modelId?: string }) =>
    request<ProviderVerificationResult>(`/api/providers/${encodeURIComponent(id)}/verify`, {
      method: 'POST',
      body: JSON.stringify(input ?? {}),
    }),

  verifyPriorityProviders: () =>
    request<{ results: ProviderVerificationResult[]; verifiedAt: string }>(
      '/api/providers/verify-priority',
      { method: 'POST' }
    ),

  discoverProviderModels: (id: string) =>
    request<{ providerId: string; discoveredCount: number; models: ModelRecord[] }>(
      `/api/providers/${encodeURIComponent(id)}/discover`,
      { method: 'POST' }
    ),

  discoverAllModels: () =>
    request<{
      refreshedProviders: string[];
      totalModelsDiscovered: number;
      errors: Array<{ providerId: string; error: string }>;
    }>('/api/providers/discover-all', { method: 'POST' }),

  listProviderKeys: (providerId: string) =>
    request<ProviderKeyRecord[]>(`/api/providers/${encodeURIComponent(providerId)}/keys`),

  addProviderKey: (
    providerId: string,
    input: {
      label: string;
      secret: string;
      ownerType?: KeyOwnerType;
      priority?: number;
      isPreferred?: boolean;
      expiresAt?: string | null;
      notes?: string | null;
    }
  ) =>
    request<ProviderKeyRecord>(`/api/providers/${encodeURIComponent(providerId)}/keys`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  updateProviderKey: (
    providerId: string,
    keyId: string,
    input: {
      label?: string;
      secret?: string;
      ownerType?: KeyOwnerType;
      priority?: number;
      enabled?: boolean;
      isPreferred?: boolean;
      expiresAt?: string | null;
      notes?: string | null;
    }
  ) =>
    request<ProviderKeyRecord>(
      `/api/providers/${encodeURIComponent(providerId)}/keys/${encodeURIComponent(keyId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(input),
      }
    ),

  deleteProviderKey: (providerId: string, keyId: string) =>
    request<{ deleted: boolean }>(
      `/api/providers/${encodeURIComponent(providerId)}/keys/${encodeURIComponent(keyId)}`,
      { method: 'DELETE' }
    ),

  testProviderKey: (providerId: string, keyId: string) =>
    request<{
      ok: boolean;
      connectionStatus: string;
      healthStatus: string;
      httpStatus: number | null;
      latencyMs: number;
      message: string;
      modelAvailableCount?: number;
    }>(
      `/api/providers/${encodeURIComponent(providerId)}/keys/${encodeURIComponent(keyId)}/test`,
      { method: 'POST' }
    ),

  listModels: (params?: {
    providerId?: string;
    freeOnly?: boolean;
    capability?: string;
    search?: string;
  }) => {
    const qs = new URLSearchParams();
    if (params?.providerId && params.providerId !== 'all') qs.set('providerId', params.providerId);
    if (params?.freeOnly) qs.set('freeOnly', 'true');
    if (params?.capability && params.capability !== 'all') qs.set('capability', params.capability);
    if (params?.search) qs.set('search', params.search);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<ModelRecord[]>(`/api/models${suffix}`);
  },

  registerManualModel: (input: {
    providerId: string;
    modelId: string;
    displayName?: string;
    description?: string;
    contextLength?: number | null;
    supportsStreaming?: boolean;
    supportsToolCalling?: boolean;
    supportsVision?: boolean;
    supportsImageGeneration?: boolean;
    supportsReasoning?: boolean;
    freeTierStatus?: ModelRecord['freeTierStatus'];
  }) =>
    request<ModelRecord>('/api/models', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  listRoutes: () => request<ProviderRouteConfig[]>('/api/routes'),

  updateRoute: (
    taskType: RoutingTaskType,
    input: {
      mode?: 'auto' | 'manual';
      preferredProviderId?: string | null;
      preferredModelId?: string | null;
      preferredKeyId?: string | null;
      costPreference?: CostPreference;
      fallbackEnabled?: boolean;
    }
  ) =>
    request<ProviderRouteConfig>(`/api/routes/${encodeURIComponent(taskType)}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),

  previewRoute: (input: {
    taskType?: RoutingTaskType;
    mode?: 'auto' | 'manual';
    preferredProviderId?: string | null;
    preferredModelId?: string | null;
    preferredKeyId?: string | null;
    requiresTools?: boolean;
    requiresStreaming?: boolean;
    requiresVision?: boolean;
  }) =>
    request<RouteDecisionPreview>('/api/ai/route/preview', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  listProviderHealth: (params?: { providerId?: string; limit?: number }) => {
    const qs = new URLSearchParams();
    if (params?.providerId && params.providerId !== 'all') qs.set('providerId', params.providerId);
    if (params?.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<ProviderHealthEntry[]>(`/api/providers/health${suffix}`);
  },

  listProviderUsage: () => request<ProviderUsageSummary[]>('/api/providers/usage'),

  listOmegaCatalog: (params?: {
    category?: string;
    capabilityType?: string;
    search?: string;
  }) => {
    const qs = new URLSearchParams();
    if (params?.category && params.category !== 'all') qs.set('category', params.category);
    if (params?.capabilityType && params.capabilityType !== 'all')
      qs.set('capabilityType', params.capabilityType);
    if (params?.search) qs.set('search', params.search);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<OmegaEndpointRecord[]>(`/api/omega/catalog${suffix}`);
  },

  refreshOmegaCatalog: () =>
    request<{ totalDiscovered: number; endpoints: OmegaEndpointRecord[] }>(
      '/api/omega/catalog/refresh',
      { method: 'POST' }
    ),

  listOmegaTests: (route?: string, limit = 50) => {
    const qs = new URLSearchParams();
    if (route) qs.set('route', route);
    qs.set('limit', String(limit));
    return request<OmegaEndpointTestResult[]>(`/api/omega/tests?${qs.toString()}`);
  },

  testOmegaEndpoint: (input: {
    route: string;
    method?: string;
    params?: Record<string, unknown>;
  }) =>
    request<OmegaEndpointTestResult>('/api/omega/test', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  verifyCoreOmegaEndpoints: () =>
    request<{ results: OmegaEndpointTestResult[]; verifiedAt: string }>(
      '/api/omega/verify-core',
      { method: 'POST' }
    ),

  generateOmegaImage: (input: {
    prompt: string;
    ratio?: '1:1' | '16:9' | '9:16' | '4:3' | '3:4';
  }) =>
    request<OmegaImageGenerationResult>('/api/omega/images/generate', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  saveOmegaImageToWorkspace: (input: { imageUrl: string; path: string }) =>
    request<ToolExecutionRecord>('/api/omega/images/save', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  listConversations: () => request<Conversation[]>('/api/conversations'),

  createConversation: (input?: {
    title?: string;
    agentId?: AgentId;
    projectId?: string | null;
    routingMode?: 'auto' | 'manual';
    preferredProviderId?: string | null;
    preferredModelId?: string | null;
    preferredKeyId?: string | null;
  }) =>
    request<Conversation>('/api/conversations', {
      method: 'POST',
      body: JSON.stringify(input ?? {}),
    }),

  updateConversation: (
    id: string,
    input: {
      title?: string;
      agentId?: AgentId;
      projectId?: string | null;
      routingMode?: 'auto' | 'manual';
      preferredProviderId?: string | null;
      preferredModelId?: string | null;
      preferredKeyId?: string | null;
    }
  ) =>
    request<Conversation>(`/api/conversations/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),

  deleteConversation: (id: string) =>
    request<{ deleted: boolean }>(`/api/conversations/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  listMessages: (conversationId: string) =>
    request<ChatMessage[]>(`/api/conversations/${encodeURIComponent(conversationId)}/messages`),

  listTasks: (params?: { status?: string; priority?: string; projectId?: string }) => {
    const qs = new URLSearchParams();
    if (params?.status && params.status !== 'all') qs.set('status', params.status);
    if (params?.priority && params.priority !== 'all') qs.set('priority', params.priority);
    if (params?.projectId && params.projectId !== 'all') qs.set('projectId', params.projectId);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<TaskRecord[]>(`/api/tasks${suffix}`);
  },

  createTask: (input: {
    title: string;
    description?: string;
    priority?: TaskPriority;
    status?: TaskStatus;
    projectId?: string | null;
    agentId?: AgentId;
  }) =>
    request<TaskRecord>('/api/tasks', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  updateTask: (
    id: string,
    input: {
      title?: string;
      description?: string;
      priority?: TaskPriority;
      status?: TaskStatus;
      projectId?: string | null;
      agentId?: AgentId;
    }
  ) =>
    request<TaskRecord>(`/api/tasks/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),

  deleteTask: (id: string) =>
    request<{ deleted: boolean }>(`/api/tasks/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  getTaskHistory: (id: string) =>
    request<TaskHistoryEntry[]>(`/api/tasks/${encodeURIComponent(id)}/history`),

  planTask: (id: string) =>
    request<{ task: TaskRecord; plan: string }>(`/api/tasks/${encodeURIComponent(id)}/plan`, {
      method: 'POST',
    }),

  listProjects: () => request<ProjectRecord[]>('/api/projects'),

  getProjectDetail: (id: string) =>
    request<{
      project: ProjectRecord;
      tasks: TaskRecord[];
      memories: MemoryRecord[];
      conversations: Conversation[];
    }>(`/api/projects/${encodeURIComponent(id)}`),

  createProject: (input: {
    name: string;
    description?: string;
    status?: ProjectStatus;
    notes?: string;
  }) =>
    request<ProjectRecord>('/api/projects', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  updateProject: (
    id: string,
    input: { name?: string; description?: string; status?: ProjectStatus; notes?: string }
  ) =>
    request<ProjectRecord>(`/api/projects/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),

  deleteProject: (id: string) =>
    request<{ deleted: boolean }>(`/api/projects/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  listMemories: (params?: { category?: string; projectId?: string; search?: string }) => {
    const qs = new URLSearchParams();
    if (params?.category && params.category !== 'all') qs.set('category', params.category);
    if (params?.projectId && params.projectId !== 'all') qs.set('projectId', params.projectId);
    if (params?.search) qs.set('search', params.search);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<MemoryRecord[]>(`/api/memories${suffix}`);
  },

  createMemory: (input: {
    category: MemoryCategory;
    title: string;
    content: string;
    projectId?: string | null;
    sourceConversationId?: string | null;
  }) =>
    request<MemoryRecord>('/api/memories', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  updateMemory: (
    id: string,
    input: {
      category?: MemoryCategory;
      title?: string;
      content?: string;
      projectId?: string | null;
    }
  ) =>
    request<MemoryRecord>(`/api/memories/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),

  deleteMemory: (id: string) =>
    request<{ deleted: boolean }>(`/api/memories/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  listTools: () => request<ToolDefinition[]>('/api/tools'),

  listWorkspaceFiles: () => request<WorkspaceFileEntry[]>('/api/tools/workspace'),

  listToolExecutions: (params?: { status?: string; limit?: number }) => {
    const qs = new URLSearchParams();
    if (params?.status && params.status !== 'all') qs.set('status', params.status);
    if (params?.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<ToolExecutionRecord[]>(`/api/tools/executions${suffix}`);
  },

  executeTool: (toolName: string, args: Record<string, unknown>) =>
    request<ToolExecutionRecord>('/api/tools/execute', {
      method: 'POST',
      body: JSON.stringify({ toolName, args }),
    }),

  approveToolExecution: (id: string) =>
    request<ToolExecutionRecord>(`/api/tools/executions/${encodeURIComponent(id)}/approve`, {
      method: 'POST',
    }),

  rejectToolExecution: (id: string, reason?: string) =>
    request<ToolExecutionRecord>(`/api/tools/executions/${encodeURIComponent(id)}/reject`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),

  listActivity: (params?: {
    eventType?: string;
    severity?: string;
    search?: string;
    limit?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params?.eventType && params.eventType !== 'all') qs.set('eventType', params.eventType);
    if (params?.severity && params.severity !== 'all') qs.set('severity', params.severity);
    if (params?.search) qs.set('search', params.search);
    if (params?.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<ActivityLogEntry[]>(`/api/activity${suffix}`);
  },

  getSettings: () => request<AtlasSettings>('/api/settings'),

  updateSettings: (patch: Partial<AtlasSettings>) =>
    request<AtlasSettings>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  getLocalAgentStatus: () => request<LocalAgentBridgeStatus>('/api/local-agent'),
};

export interface ChatStreamHandlers {
  onMessageStart: (message: ChatMessage) => void;
  onDelta: (delta: string, fullText: string) => void;
  onToolExecution: (execution: ToolExecutionRecord) => void;
  onDone: (message: ChatMessage) => void;
  onError: (errorMessage: string, message?: ChatMessage) => void;
}

export async function streamChatTurn(options: {
  conversationId: string;
  message?: string;
  regenerateLast?: boolean;
  agentId?: AgentId;
  routingMode?: 'auto' | 'manual';
  providerId?: string | null;
  modelId?: string | null;
  keyId?: string | null;
  signal: AbortSignal;
  handlers: ChatStreamHandlers;
}): Promise<void> {
  const res = await fetch(
    `/api/conversations/${encodeURIComponent(options.conversationId)}/chat`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: options.message,
        regenerateLast: options.regenerateLast,
        agentId: options.agentId,
        routingMode: options.routingMode,
        providerId: options.providerId,
        modelId: options.modelId,
        keyId: options.keyId,
      }),
      signal: options.signal,
    }
  );

  if (!res.ok) {
    const text = await res.text();
    let msg = `Chat request failed (${res.status})`;
    try {
      const parsed = JSON.parse(text) as { error?: string };
      if (parsed?.error) msg = parsed.error;
    } catch {
      if (text) msg = text;
    }
    throw new ApiError(msg, res.status);
  }

  if (!res.body) {
    throw new Error('Streaming response body unavailable.');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const dispatchEvent = (eventName: string, rawData: string) => {
    try {
      const data = JSON.parse(rawData);
      if (eventName === 'message_start') {
        options.handlers.onMessageStart(data as ChatMessage);
      } else if (eventName === 'delta') {
        options.handlers.onDelta(data.delta as string, data.fullText as string);
      } else if (eventName === 'tool_execution') {
        options.handlers.onToolExecution(data as ToolExecutionRecord);
      } else if (eventName === 'done') {
        options.handlers.onDone(data as ChatMessage);
      } else if (eventName === 'error') {
        options.handlers.onError(
          (data.message as string) || 'Chat stream error',
          data.msg as ChatMessage | undefined
        );
      }
    } catch {
      // Ignore partial malformed frames
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let boundaryIndex = buffer.indexOf('\n\n');
    while (boundaryIndex !== -1) {
      const rawFrame = buffer.slice(0, boundaryIndex);
      buffer = buffer.slice(boundaryIndex + 2);
      boundaryIndex = buffer.indexOf('\n\n');

      let eventName = 'message';
      const dataLines: string[] = [];
      for (const line of rawFrame.split('\n')) {
        if (line.startsWith('event:')) {
          eventName = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).trim());
        }
      }
      if (dataLines.length > 0) {
        dispatchEvent(eventName, dataLines.join('\n'));
      }
    }
  }
}
