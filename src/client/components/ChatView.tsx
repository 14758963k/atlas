import {
  AlertCircle,
  BookmarkPlus,
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Cpu,
  FolderKanban,
  RefreshCw,
  Route,
  Send,
  ShieldAlert,
  Square,
  User,
  Wrench,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  AgentDefinition,
  AgentId,
  AtlasSettings,
  ChatMessage,
  Conversation,
  ConversationMode,
  MemoryCategory,
  ModelRecord,
  ProjectRecord,
  ProviderDefinition,
  RouteDecisionPreview,
  RoutingTaskType,
  ToolExecutionRecord,
} from '../../shared/types';
import { api, streamChatTurn } from '../api/client';
import { MarkdownRenderer } from './MarkdownRenderer';

function agentToRoutingTask(agentId: AgentId): RoutingTaskType {
  if (agentId === 'coding') return 'coding';
  if (agentId === 'research') return 'research';
  if (agentId === 'system') return 'tool_calling';
  return 'general';
}

const MODE_LABELS: Record<ConversationMode, string> = {
  answer: 'Answering',
  plan: 'Planning',
  tool_request: 'Awaiting Tool Approval',
  tool_result: 'Verified Tool Execution',
};

function isProviderReady(p: ProviderDefinition): boolean {
  return (
    p.enabled &&
    (p.isPublicKeyless ||
      p.isLocal ||
      Boolean(p.hasEnvKey) ||
      (p.enabledKeyCount ?? 0) > 0 ||
      p.healthStatus === 'healthy')
  );
}

const STARTER_PROMPTS = [
  'List the files currently inside my ATLAS workspace and summarize README.md.',
  'Create a structured 4-step plan for organizing my local engineering projects.',
  'Calculate (1240 * 1.15) + sqrt(2025) using the safe calculator tool.',
  'Draft a workspace note at notes/atlas-checklist.md summarizing our workspace setup.',
];

function ToolExecutionCard({
  execution,
  onApprove,
  onReject,
  busyId,
}: {
  execution: ToolExecutionRecord;
  onApprove: (id: string) => Promise<void>;
  onReject: (id: string) => Promise<void>;
  busyId: string | null;
}) {
  const [expanded, setExpanded] = useState(execution.status === 'pending_approval');
  const isBusy = busyId === execution.id;

  const statusColor =
    execution.status === 'completed'
      ? 'text-[#35C98A]'
      : execution.status === 'pending_approval'
        ? 'text-[#F0B45C]'
        : execution.status === 'failed' || execution.status === 'rejected'
          ? 'text-[#EF6461]'
          : 'text-[#648BFF]';

  return (
    <div className="mt-3 rounded-lg border border-[#1E2634] bg-[#0B0E14] text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          {execution.status === 'pending_approval' ? (
            <ShieldAlert className="h-3.5 w-3.5 text-[#F0B45C]" />
          ) : (
            <Wrench className="h-3.5 w-3.5 text-[#648BFF]" />
          )}
          <span className="font-mono font-medium text-[#E8ECF4]">{execution.toolName}</span>
          <span aria-hidden="true" className="text-[#858FA3]">
            ·
          </span>
          <span className={`font-medium ${statusColor}`}>
            {execution.status.replaceAll('_', ' ')}
          </span>
          {execution.durationMs !== null && (
            <>
              <span aria-hidden="true" className="text-[#858FA3]">
                ·
              </span>
              <span className="font-mono text-[#858FA3] tabular-nums">
                {execution.durationMs}ms
              </span>
            </>
          )}
        </div>

        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="text-xs font-medium text-[#858FA3] hover:text-[#E8ECF4]"
        >
          {expanded ? 'Hide details' : 'Inspect'}
        </button>
      </div>

      {execution.status === 'pending_approval' && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#1E2634] bg-[#171D27]/60 px-3.5 py-2.5">
          <span className="text-xs text-[#E8ECF4]">
            Write operation requires explicit approval before modifying the workspace.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void onReject(execution.id)}
              className="inline-flex items-center gap-1 rounded border border-[#1E2634] bg-[#11151D] px-2.5 py-1 text-xs font-medium text-[#E8ECF4] hover:border-[#EF6461] hover:text-[#EF6461] disabled:opacity-50"
            >
              <X className="h-3 w-3" />
              <span>Reject</span>
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void onApprove(execution.id)}
              className="inline-flex items-center gap-1 rounded bg-[#35C98A] px-3 py-1 text-xs font-semibold text-[#090B10] hover:bg-[#4AD89B] disabled:opacity-50"
            >
              <Check className="h-3 w-3" />
              <span>{isBusy ? 'Executing...' : 'Approve & Execute'}</span>
            </button>
          </div>
        </div>
      )}

      {expanded && (
        <div className="space-y-2 border-t border-[#1E2634] px-3.5 py-2.5 font-mono text-[11px]">
          <div>
            <div className="mb-1 text-[#858FA3]">Input Parameters</div>
            <pre className="overflow-x-auto rounded bg-[#11151D] p-2 text-[#E8ECF4]">
              {JSON.stringify(execution.input, null, 2)}
            </pre>
          </div>
          {execution.result !== null && (
            <div>
              <div className="mb-1 text-[#858FA3]">Verified Output</div>
              <pre className="max-h-48 overflow-auto rounded bg-[#11151D] p-2 text-[#35C98A]">
                {JSON.stringify(execution.result, null, 2)}
              </pre>
            </div>
          )}
          {execution.errorMessage && (
            <div>
              <div className="mb-1 text-[#EF6461]">Error / Status Note</div>
              <div className="rounded bg-[#11151D] p-2 text-[#EF6461]">
                {execution.errorMessage}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function ChatView({
  conversation,
  agents,
  projects,
  settings,
  onConversationUpdated,
  onDataMutated,
}: {
  conversation: Conversation;
  agents: AgentDefinition[];
  projects: ProjectRecord[];
  settings: AtlasSettings;
  onConversationUpdated: (updated: Conversation) => void;
  onDataMutated: () => void;
}) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [busyToolId, setBusyToolId] = useState<string | null>(null);
  const [memoryDraft, setMemoryDraft] = useState<{
    title: string;
    content: string;
    category: MemoryCategory;
  } | null>(null);
  const [memorySaving, setMemorySaving] = useState(false);

  const [providers, setProviders] = useState<ProviderDefinition[]>([]);
  const [models, setModels] = useState<ModelRecord[]>([]);
  const [expandedFallbacks, setExpandedFallbacks] = useState<Record<string, boolean>>({});
  const [retryModelValue, setRetryModelValue] = useState('');
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const [routeDiagnostics, setRouteDiagnostics] = useState<RouteDecisionPreview | null>(null);
  const [diagnosticsLoading, setDiagnosticsLoading] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const scrollEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void Promise.all([api.listProviders(), api.listModels()])
      .then(([p, m]) => {
        setProviders(p);
        setModels(m);
      })
      .catch(() => {
        // Non-blocking: routing still defaults cleanly on server
      });
  }, []);

  const loadMessages = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const list = await api.listMessages(conversation.id);
      setMessages(list);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to load messages.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadMessages();
    return () => {
      abortRef.current?.abort();
    };
  }, [conversation.id]);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, isStreaming]);

  const activeAgent = agents.find((a) => a.id === conversation.agentId) ?? agents[0];

  const handleAgentChange = async (agentId: AgentId) => {
    try {
      const updated = await api.updateConversation(conversation.id, { agentId });
      onConversationUpdated(updated);
    } catch (err) {
      setStreamError(err instanceof Error ? err.message : 'Unable to switch agent.');
    }
  };

  const routingMode = conversation.routingMode ?? 'auto';
  const enabledProviders = useMemo(
    () => providers.filter((p) => p.enabled),
    [providers]
  );

  const selectedProviderId =
    conversation.preferredProviderId ??
    enabledProviders.find((p) => isProviderReady(p))?.id ??
    enabledProviders[0]?.id ??
    'gemini';

  const modelsForSelectedProvider = useMemo(
    () => models.filter((m) => m.providerId === selectedProviderId),
    [models, selectedProviderId]
  );

  const selectedModelId =
    conversation.preferredModelId ??
    modelsForSelectedProvider[0]?.modelId ??
    providers.find((p) => p.id === selectedProviderId)?.defaultModel ??
    '';

  const activeSupportsStreaming = useMemo(() => {
    if (!settings.ai.streamResponses) return false;
    if (routingMode === 'manual') {
      const pDef = providers.find((p) => p.id === selectedProviderId);
      const mDef = models.find(
        (m) => m.providerId === selectedProviderId && m.modelId === selectedModelId
      );
      if (mDef) return mDef.supportsStreaming && (pDef?.supportsStreaming ?? true);
      if (pDef) return pDef.supportsStreaming;
    } else if (routeDiagnostics?.selected) {
      return routeDiagnostics.selected.supportsStreaming;
    }
    return true;
  }, [
    settings.ai.streamResponses,
    routingMode,
    providers,
    models,
    selectedProviderId,
    selectedModelId,
    routeDiagnostics,
  ]);

  useEffect(() => {
    if (!diagnosticsOpen) return;
    setDiagnosticsLoading(true);
    void api
      .previewRoute({
        taskType: agentToRoutingTask(conversation.agentId),
        mode: routingMode,
        preferredProviderId: routingMode === 'manual' ? selectedProviderId : undefined,
        preferredModelId: routingMode === 'manual' ? selectedModelId || undefined : undefined,
        preferredKeyId: routingMode === 'manual' ? conversation.preferredKeyId : undefined,
        requiresStreaming: settings.ai.streamResponses,
      })
      .then((res) => setRouteDiagnostics(res))
      .catch(() => {
        // Ignore transient diagnostics errors
      })
      .finally(() => setDiagnosticsLoading(false));
  }, [
    diagnosticsOpen,
    conversation.agentId,
    conversation.preferredKeyId,
    routingMode,
    selectedProviderId,
    selectedModelId,
    settings.ai.streamResponses,
  ]);

  const handleRoutingModeChange = async (mode: 'auto' | 'manual') => {
    try {
      const nextProviderId = mode === 'manual' ? selectedProviderId : null;
      const nextModelId = mode === 'manual' ? selectedModelId || null : null;
      const updated = await api.updateConversation(conversation.id, {
        routingMode: mode,
        preferredProviderId: nextProviderId,
        preferredModelId: nextModelId,
      });
      onConversationUpdated(updated);
    } catch (err) {
      setStreamError(err instanceof Error ? err.message : 'Unable to update routing mode.');
    }
  };

  const handleProviderChange = async (providerId: string) => {
    const providerModels = models.filter((m) => m.providerId === providerId);
    const providerDef = providers.find((p) => p.id === providerId);
    const defaultModelId = providerModels[0]?.modelId ?? providerDef?.defaultModel ?? null;
    try {
      const updated = await api.updateConversation(conversation.id, {
        routingMode: 'manual',
        preferredProviderId: providerId,
        preferredModelId: defaultModelId,
      });
      onConversationUpdated(updated);
    } catch (err) {
      setStreamError(err instanceof Error ? err.message : 'Unable to switch provider.');
    }
  };

  const handleModelChange = async (modelId: string) => {
    try {
      const updated = await api.updateConversation(conversation.id, {
        routingMode: 'manual',
        preferredProviderId: selectedProviderId,
        preferredModelId: modelId || null,
      });
      onConversationUpdated(updated);
    } catch (err) {
      setStreamError(err instanceof Error ? err.message : 'Unable to switch model.');
    }
  };

  const handleProjectChange = async (projectId: string) => {
    try {
      const updated = await api.updateConversation(conversation.id, {
        projectId: projectId || null,
      });
      onConversationUpdated(updated);
    } catch (err) {
      setStreamError(err instanceof Error ? err.message : 'Unable to link project.');
    }
  };

  const runTurn = async (opts: {
    message?: string;
    regenerateLast?: boolean;
    overrideRoutingMode?: 'auto' | 'manual';
    overrideProviderId?: string | null;
    overrideModelId?: string | null;
    overrideKeyId?: string | null;
  }) => {
    if (isStreaming) return;
    setStreamError(null);
    setIsStreaming(true);

    const controller = new AbortController();
    abortRef.current = controller;

    if (opts.message) {
      const optimisticUser: ChatMessage = {
        id: `temp-user-${Date.now()}`,
        conversationId: conversation.id,
        role: 'user',
        content: opts.message,
        agentId: conversation.agentId,
        status: 'complete',
        errorMessage: null,
        toolExecutions: [],
        mode: 'answer',
        createdAt: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, optimisticUser]);
    } else if (opts.regenerateLast) {
      setMessages((prev) => {
        const last = prev[prev.length - 1];
        if (last?.role === 'assistant') {
          return prev.slice(0, -1);
        }
        return prev;
      });
    }

    let streamingMsgId: string | null = null;

    try {
      const effectiveRoutingMode = opts.overrideRoutingMode ?? routingMode;
      const effectiveProviderId =
        opts.overrideProviderId !== undefined
          ? opts.overrideProviderId
          : effectiveRoutingMode === 'manual'
            ? selectedProviderId
            : null;
      const effectiveModelId =
        opts.overrideModelId !== undefined
          ? opts.overrideModelId
          : effectiveRoutingMode === 'manual'
            ? selectedModelId || null
            : null;

      await streamChatTurn({
        conversationId: conversation.id,
        message: opts.message,
        regenerateLast: opts.regenerateLast,
        agentId: conversation.agentId,
        routingMode: effectiveRoutingMode,
        providerId: effectiveProviderId,
        modelId: effectiveModelId,
        keyId: opts.overrideKeyId ?? conversation.preferredKeyId ?? null,
        signal: controller.signal,
        handlers: {
          onMessageStart: (assistantMsg) => {
            streamingMsgId = assistantMsg.id;
            setMessages((prev) => [...prev, assistantMsg]);
          },
          onDelta: (_delta, fullText) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === streamingMsgId ? { ...m, content: fullText } : m
              )
            );
            scrollEndRef.current?.scrollIntoView({ behavior: 'auto' });
          },
          onToolExecution: (execution) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === streamingMsgId
                  ? {
                      ...m,
                      toolExecutions: [
                        ...m.toolExecutions.filter((t) => t.id !== execution.id),
                        execution,
                      ],
                    }
                  : m
              )
            );
            onDataMutated();
          },
          onDone: (finalMsg) => {
            setMessages((prev) =>
              prev.map((m) => (m.id === finalMsg.id ? finalMsg : m))
            );
          },
          onError: (errMsg, errRecord) => {
            setStreamError(errMsg);
            if (errRecord) {
              setMessages((prev) =>
                prev.map((m) => (m.id === errRecord.id ? errRecord : m))
              );
            }
          },
        },
      });
      await loadMessages();
      const refreshedConvo = await api.listConversations();
      const updated = refreshedConvo.find((c) => c.id === conversation.id);
      if (updated) onConversationUpdated(updated);
      onDataMutated();
    } catch (err) {
      if ((err as Error).name === 'AbortError') {
        await loadMessages();
      } else {
        setStreamError(err instanceof Error ? err.message : 'Streaming failed.');
        await loadMessages();
      }
    } finally {
      setIsStreaming(false);
      abortRef.current = null;
    }
  };

  const handleSend = () => {
    const trimmed = input.trim();
    if (!trimmed || isStreaming) return;
    setInput('');
    void runTurn({ message: trimmed });
  };

  const handleStop = () => {
    abortRef.current?.abort();
  };

  const handleApproveTool = async (executionId: string) => {
    setBusyToolId(executionId);
    try {
      await api.approveToolExecution(executionId);
      await loadMessages();
      onDataMutated();
    } catch (err) {
      setStreamError(err instanceof Error ? err.message : 'Approval failed.');
    } finally {
      setBusyToolId(null);
    }
  };

  const handleRejectTool = async (executionId: string) => {
    setBusyToolId(executionId);
    try {
      await api.rejectToolExecution(executionId, 'Rejected by operator in chat.');
      await loadMessages();
      onDataMutated();
    } catch (err) {
      setStreamError(err instanceof Error ? err.message : 'Rejection failed.');
    } finally {
      setBusyToolId(null);
    }
  };

  const handleSaveMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!memoryDraft) return;
    setMemorySaving(true);
    try {
      await api.createMemory({
        title: memoryDraft.title,
        content: memoryDraft.content,
        category: memoryDraft.category,
        projectId: conversation.projectId,
        sourceConversationId: conversation.id,
      });
      setMemoryDraft(null);
      onDataMutated();
    } catch (err) {
      setStreamError(err instanceof Error ? err.message : 'Failed to save memory.');
    } finally {
      setMemorySaving(false);
    }
  };

  const lastMessage = messages[messages.length - 1];

  return (
    <div className="flex h-[calc(100vh-7.5rem)] flex-col overflow-hidden rounded-xl border border-[#1E2634] bg-[#11151D]">
      {/* Chat Context Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1E2634] px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <div className="min-w-0">
            <h2 className="truncate font-display text-sm font-semibold text-[#E8ECF4]">
              {conversation.title}
            </h2>
            {activeAgent && (
              <p className="truncate text-xs text-[#858FA3]">{activeAgent.role}</p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Routing Mode & Provider/Model Selector */}
          <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-[#1E2634] bg-[#090B10] p-1">
            <button
              type="button"
              disabled={isStreaming}
              onClick={() => void handleRoutingModeChange('auto')}
              className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium transition-colors ${
                routingMode === 'auto'
                  ? 'bg-[#171D27] text-[#648BFF]'
                  : 'text-[#858FA3] hover:text-[#E8ECF4]'
              }`}
            >
              <Route className="h-3 w-3" />
              <span>Auto</span>
            </button>
            <button
              type="button"
              disabled={isStreaming}
              onClick={() => void handleRoutingModeChange('manual')}
              className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium transition-colors ${
                routingMode === 'manual'
                  ? 'bg-[#171D27] text-[#E8ECF4]'
                  : 'text-[#858FA3] hover:text-[#E8ECF4]'
              }`}
            >
              <Cpu className="h-3 w-3" />
              <span>Manual</span>
            </button>
          </div>

          {routingMode === 'manual' && (
            <>
              <select
                aria-label="Provider"
                value={selectedProviderId}
                disabled={isStreaming}
                onChange={(e) => void handleProviderChange(e.target.value)}
                className="max-w-[165px] rounded-lg border border-[#1E2634] bg-[#171D27] px-2.5 py-1.5 text-xs font-medium text-[#E8ECF4] focus:border-[#648BFF] focus:outline-none"
              >
                {enabledProviders.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {!isProviderReady(p) ? ' (not ready)' : ''}
                  </option>
                ))}
              </select>

              <select
                aria-label="Model"
                value={selectedModelId}
                disabled={isStreaming}
                onChange={(e) => void handleModelChange(e.target.value)}
                className="max-w-[190px] rounded-lg border border-[#1E2634] bg-[#171D27] px-2.5 py-1.5 font-mono text-xs text-[#E8ECF4] focus:border-[#648BFF] focus:outline-none"
              >
                {modelsForSelectedProvider.length === 0 ? (
                  <option value={selectedModelId}>
                    {selectedModelId || 'Provider default'}
                  </option>
                ) : (
                  modelsForSelectedProvider.map((m) => (
                    <option key={m.id} value={m.modelId}>
                      {m.modelId}
                    </option>
                  ))
                )}
              </select>
            </>
          )}

          <label className="flex items-center gap-2 text-xs text-[#858FA3]">
            <Bot className="h-3.5 w-3.5 text-[#648BFF]" />
            <select
              aria-label="Active Agent"
              value={conversation.agentId}
              disabled={isStreaming}
              onChange={(e) => void handleAgentChange(e.target.value as AgentId)}
              className="rounded-lg border border-[#1E2634] bg-[#171D27] px-2.5 py-1.5 text-xs font-medium text-[#E8ECF4] focus:border-[#648BFF] focus:outline-none"
            >
              {agents.map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agent.name}
                </option>
              ))}
            </select>
          </label>

          <label className="flex items-center gap-2 text-xs text-[#858FA3]">
            <FolderKanban className="h-3.5 w-3.5 text-[#8D7BFF]" />
            <select
              aria-label="Linked Project"
              value={conversation.projectId ?? ''}
              disabled={isStreaming}
              onChange={(e) => void handleProjectChange(e.target.value)}
              className="max-w-[160px] rounded-lg border border-[#1E2634] bg-[#171D27] px-2.5 py-1.5 text-xs font-medium text-[#E8ECF4] focus:border-[#648BFF] focus:outline-none"
            >
              <option value="">No project linked</option>
              {projects.map((proj) => (
                <option key={proj.id} value={proj.id}>
                  {proj.name}
                </option>
              ))}
            </select>
          </label>

          <button
            type="button"
            onClick={() => setDiagnosticsOpen((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              diagnosticsOpen
                ? 'border-[#648BFF]/60 bg-[#171D27] text-[#E8ECF4]'
                : 'border-[#1E2634] bg-[#090B10] text-[#858FA3] hover:text-[#E8ECF4]'
            }`}
          >
            <Route className="h-3.5 w-3.5 text-[#648BFF]" />
            <span>Route Diagnostics</span>
          </button>
        </div>
      </div>

      {diagnosticsOpen && (
        <div className="border-b border-[#1E2634] bg-[#090B10] px-4 py-3 text-xs">
          {diagnosticsLoading ? (
            <div className="font-mono text-[11px] text-[#858FA3]">
              Computing provider routing plan...
            </div>
          ) : routeDiagnostics ? (
            <div className="space-y-1.5 font-mono text-[11px]">
              <div className="flex flex-wrap items-center gap-2 text-[#B8C1D4]">
                <span>Task: {routeDiagnostics.requestedTaskType}</span>
                <span aria-hidden="true">·</span>
                <span>Mode: {routeDiagnostics.mode}</span>
                <span aria-hidden="true">·</span>
                <span>
                  Required: {routeDiagnostics.requiredCapabilities.join(', ')}
                </span>
              </div>
              {routeDiagnostics.selected ? (
                <div className="text-[#E8ECF4]">
                  <span className="text-[#35C98A]">Selected:</span>{' '}
                  {routeDiagnostics.selected.providerName} · {routeDiagnostics.selected.modelId} ·{' '}
                  {routeDiagnostics.selected.keyLabel || 'Keyless'} ·{' '}
                  {routeDiagnostics.selected.supportsStreaming ? 'streaming' : 'non-streaming'} ·{' '}
                  {routeDiagnostics.selected.supportsToolCalling ? 'tools' : 'no-tools'}
                  {routeDiagnostics.selectionReason ? (
                    <span className="text-[#858FA3]"> — {routeDiagnostics.selectionReason}</span>
                  ) : null}
                </div>
              ) : (
                <div className="text-[#EF6461]">{routeDiagnostics.unavailableReason}</div>
              )}
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-[#858FA3]">
                <span>
                  Candidates ({routeDiagnostics.candidateProviders.length}):{' '}
                  {routeDiagnostics.candidateProviders
                    .slice(0, 4)
                    .map((c) => `${c.providerId}:${c.modelId}`)
                    .join(' -> ') || 'None'}
                </span>
                {routeDiagnostics.excludedProviders.length > 0 && (
                  <span>
                    Excluded ({routeDiagnostics.excludedProviders.length}):{' '}
                    {routeDiagnostics.excludedProviders
                      .slice(0, 3)
                      .map((e) => `${e.providerId} (${e.reason})`)
                      .join('; ')}
                  </span>
                )}
              </div>
            </div>
          ) : null}
        </div>
      )}

      {/* Messages Viewport */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6">
        {loading ? (
          <div className="space-y-4">
            <div className="h-16 w-2/3 animate-pulse rounded-xl bg-[#171D27]" />
            <div className="h-28 w-4/5 animate-pulse rounded-xl bg-[#171D27]" />
          </div>
        ) : loadError ? (
          <div className="rounded-xl border border-[#EF6461]/40 bg-[#171D27] p-4 text-sm text-[#EF6461]">
            {loadError}
          </div>
        ) : messages.length === 0 ? (
          <div className="mx-auto flex max-w-2xl flex-col items-center justify-center py-12 text-center">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#1E2634] bg-[#171D27]">
              <Bot className="h-5 w-5 text-[#648BFF]" />
            </div>
            <h3 className="mt-4 font-display text-lg font-semibold text-[#E8ECF4]">
              {activeAgent?.name ?? 'Core Agent'} Ready
            </h3>
            <p className="mt-1.5 max-w-lg text-sm text-[#858FA3]">
              {activeAgent?.description ??
                'Ask a question, plan structured tasks, or invoke safe workspace tools with explicit approval.'}
            </p>
            <div className="mt-6 grid w-full grid-cols-1 gap-2.5 sm:grid-cols-2">
              {STARTER_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => void runTurn({ message: prompt })}
                  className="rounded-lg border border-[#1E2634] bg-[#171D27]/70 p-3 text-left text-xs leading-relaxed text-[#B8C1D4] transition-colors hover:border-[#648BFF]/60 hover:bg-[#171D27] hover:text-[#E8ECF4]"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="mx-auto max-w-3xl space-y-6">
            {messages.map((msg, idx) => {
              const isUser = msg.role === 'user';
              const isLastAssistant = !isUser && idx === messages.length - 1;
              const isMsgStreaming = msg.status === 'streaming';

              return (
                <div key={msg.id} className="space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs text-[#858FA3]">
                    <div className="flex items-center gap-2">
                      {isUser ? (
                        <User className="h-3.5 w-3.5 text-[#858FA3]" />
                      ) : (
                        <Bot className="h-3.5 w-3.5 text-[#648BFF]" />
                      )}
                      <span className="font-medium text-[#E8ECF4]">
                        {isUser
                          ? settings.profile.name
                          : agents.find((a) => a.id === msg.agentId)?.name ?? 'ATLAS'}
                      </span>

                      {!isUser && settings.appearance.showOperationMode && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-[#8D7BFF]">
                            {isMsgStreaming ? 'Generating' : MODE_LABELS[msg.mode]}
                          </span>
                        </>
                      )}

                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1 font-mono text-[11px] tabular-nums">
                        <Clock className="h-3 w-3" />
                        {new Date(msg.createdAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>

                    {!isUser && !isMsgStreaming && (
                      <div className="flex flex-wrap items-center gap-2">
                        {msg.content && (
                          <button
                            type="button"
                            onClick={() =>
                              setMemoryDraft({
                                title: conversation.title,
                                content: msg.content.slice(0, 1500),
                                category: 'summary',
                              })
                            }
                            className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs text-[#858FA3] hover:bg-[#171D27] hover:text-[#E8ECF4]"
                          >
                            <BookmarkPlus className="h-3 w-3" />
                            <span>Save Memory</span>
                          </button>
                        )}

                        {isLastAssistant && (
                          <>
                            <button
                              type="button"
                              disabled={isStreaming}
                              onClick={() => void runTurn({ regenerateLast: true })}
                              className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs text-[#858FA3] hover:bg-[#171D27] hover:text-[#E8ECF4] disabled:opacity-50"
                            >
                              <RefreshCw className="h-3 w-3" />
                              <span>Regenerate</span>
                            </button>

                            <select
                              aria-label="Retry with another model"
                              disabled={isStreaming}
                              value={retryModelValue}
                              onChange={(e) => {
                                const val = e.target.value;
                                setRetryModelValue('');
                                if (!val) return;
                                if (val === '__auto__') {
                                  void runTurn({
                                    regenerateLast: true,
                                    overrideRoutingMode: 'auto',
                                    overrideProviderId: null,
                                    overrideModelId: null,
                                  });
                                } else {
                                  const sep = val.indexOf('::');
                                  if (sep > 0) {
                                    const pId = val.slice(0, sep);
                                    const mId = val.slice(sep + 2);
                                    void runTurn({
                                      regenerateLast: true,
                                      overrideRoutingMode: 'manual',
                                      overrideProviderId: pId,
                                      overrideModelId: mId,
                                    });
                                  }
                                }
                              }}
                              className="max-w-[180px] rounded border border-[#1E2634] bg-[#171D27] px-2 py-0.5 text-[11px] text-[#B8C1D4] hover:border-[#648BFF] focus:outline-none disabled:opacity-50"
                            >
                              <option value="">Retry with model...</option>
                              <option value="__auto__">Auto (Smart Router)</option>
                              {enabledProviders
                                .filter((p) => isProviderReady(p))
                                .map((p) => {
                                  const pModels = models.filter((m) => m.providerId === p.id);
                                  if (pModels.length === 0 && p.defaultModel) {
                                    return (
                                      <option
                                        key={`${p.id}::${p.defaultModel}`}
                                        value={`${p.id}::${p.defaultModel}`}
                                      >
                                        {p.name} · {p.defaultModel}
                                      </option>
                                    );
                                  }
                                  return pModels.slice(0, 8).map((m) => (
                                    <option
                                      key={`${p.id}::${m.modelId}`}
                                      value={`${p.id}::${m.modelId}`}
                                    >
                                      {p.name} · {m.modelId}
                                    </option>
                                  ));
                                })}
                            </select>
                          </>
                        )}
                      </div>
                    )}
                  </div>

                  <div
                    className={`rounded-xl border px-4 py-3.5 ${
                      isUser
                        ? 'border-[#1E2634] bg-[#171D27]'
                        : 'border-[#1E2634] bg-[#0D1017]'
                    }`}
                  >
                    {msg.content ? (
                      <MarkdownRenderer
                        content={msg.content}
                        showLineNumbers={settings.appearance.codeLineNumbers}
                      />
                    ) : isMsgStreaming ? (
                      <div className="flex items-center gap-2 text-xs text-[#858FA3]">
                        <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-[#648BFF]" />
                        <span>
                          {activeSupportsStreaming
                            ? 'Streaming response...'
                            : `Waiting for non-streaming response (${routingMode === 'manual' ? selectedProviderId : 'provider'})...`}
                        </span>
                      </div>
                    ) : null}

                    {msg.status === 'error' && msg.errorMessage && (
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#EF6461]/40 bg-[#EF6461]/10 px-3 py-2.5 text-xs text-[#EF6461]">
                        <div className="flex items-center gap-2">
                          <AlertCircle className="h-4 w-4 shrink-0" />
                          <span>{msg.errorMessage}</span>
                        </div>
                        <button
                          type="button"
                          disabled={isStreaming}
                          onClick={() => void runTurn({ regenerateLast: true })}
                          className="inline-flex items-center gap-1 rounded bg-[#EF6461] px-2.5 py-1 font-semibold text-[#090B10] hover:bg-[#F37D7A]"
                        >
                          <RefreshCw className="h-3 w-3" />
                          <span>Retry</span>
                        </button>
                      </div>
                    )}

                    {msg.status === 'stopped' && (
                      <div className="mt-2 text-xs text-[#F0B45C]">
                        Generation stopped before completion.
                      </div>
                    )}

                    {msg.toolExecutions.length > 0 && (
                      <div className="mt-2 space-y-2">
                        {msg.toolExecutions.map((exec) => (
                          <ToolExecutionCard
                            key={exec.id}
                            execution={exec}
                            onApprove={handleApproveTool}
                            onReject={handleRejectTool}
                            busyId={busyToolId}
                          />
                        ))}
                      </div>
                    )}

                    {!isUser && !isMsgStreaming && (msg.providerId || msg.modelId) && (
                      <div className="mt-3 border-t border-[#1E2634] pt-2.5 text-[11px] text-[#858FA3]">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5 font-mono tabular-nums">
                            <span className="text-[#B8C1D4]">{msg.providerId ?? 'unknown'}</span>
                            <span aria-hidden="true">·</span>
                            <span>{msg.modelId ?? 'default'}</span>
                            {msg.keyLabel && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{msg.keyLabel}</span>
                              </>
                            )}
                            {typeof msg.latencyMs === 'number' && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{msg.latencyMs}ms</span>
                              </>
                            )}
                            <span aria-hidden="true">·</span>
                            <span>
                              {msg.tokenUsage?.reported && msg.tokenUsage.totalTokens !== null
                                ? `${msg.tokenUsage.totalTokens} tokens`
                                : 'Tokens: Not reported'}
                            </span>
                          </div>

                          {msg.fallbackEvents && msg.fallbackEvents.length > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedFallbacks((prev) => ({
                                  ...prev,
                                  [msg.id]: !prev[msg.id],
                                }))
                              }
                              className="inline-flex items-center gap-1 font-mono text-[11px] text-[#F0B45C] hover:underline"
                            >
                              {expandedFallbacks[msg.id] ? (
                                <ChevronDown className="h-3 w-3" />
                              ) : (
                                <ChevronRight className="h-3 w-3" />
                              )}
                              <span>Fallback trace ({msg.fallbackEvents.length})</span>
                            </button>
                          )}
                        </div>

                        {expandedFallbacks[msg.id] &&
                          msg.fallbackEvents &&
                          msg.fallbackEvents.length > 0 && (
                            <div className="mt-2 space-y-1 rounded-lg border border-[#1E2634] bg-[#090B10] p-2.5 font-mono text-[11px]">
                              {msg.fallbackEvents.map((ev, evIdx) => (
                                <div key={`${msg.id}-fb-${evIdx}`} className="text-[#B8C1D4]">
                                  <span className="text-[#F0B45C]">
                                    {ev.fromProviderId}/{ev.fromModelId}
                                  </span>{' '}
                                  <span aria-hidden="true">-&gt;</span>{' '}
                                  <span className="text-[#35C98A]">
                                    {ev.toProviderId}/{ev.toModelId}
                                  </span>{' '}
                                  <span className="text-[#858FA3]">
                                    ({ev.httpStatus ? `HTTP ${ev.httpStatus} · ` : ''}
                                    {ev.reason})
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
            <div ref={scrollEndRef} />
          </div>
        )}
      </div>

      {/* Inline Stream Error Banner if request failed before creating message */}
      {streamError && lastMessage?.status !== 'error' && (
        <div className="mx-4 mb-2 flex items-center justify-between gap-3 rounded-lg border border-[#EF6461]/40 bg-[#EF6461]/10 px-3.5 py-2 text-xs text-[#EF6461]">
          <span className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{streamError}</span>
          </span>
          <button
            type="button"
            onClick={() => setStreamError(null)}
            className="text-[#EF6461] hover:underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Composer */}
      <div className="border-t border-[#1E2634] bg-[#11151D] p-3.5 sm:px-6">
        <div className="mx-auto flex max-w-3xl items-end gap-3">
          <textarea
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSend();
              }
            }}
            placeholder={`Message ${activeAgent?.name ?? 'ATLAS'}... (Enter to send, Shift+Enter for newline)`}
            className="min-h-[52px] max-h-40 flex-1 resize-y rounded-xl border border-[#1E2634] bg-[#090B10] px-3.5 py-2.5 text-sm text-[#E8ECF4] placeholder-[#858FA3] focus:border-[#648BFF] focus:outline-none"
          />

          {isStreaming ? (
            <button
              type="button"
              onClick={handleStop}
              className="inline-flex h-[44px] shrink-0 items-center gap-2 rounded-xl border border-[#EF6461]/60 bg-[#EF6461]/15 px-4 text-xs font-semibold text-[#EF6461] hover:bg-[#EF6461]/25 whitespace-nowrap"
            >
              <Square className="h-3.5 w-3.5 fill-current" />
              <span>Stop</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={!input.trim()}
              onClick={handleSend}
              className="inline-flex h-[44px] shrink-0 items-center gap-2 rounded-xl bg-[#648BFF] px-4 text-xs font-semibold text-[#090B10] transition-colors hover:bg-[#7A9CFF] disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap"
            >
              <Send className="h-3.5 w-3.5" />
              <span>Send</span>
            </button>
          )}
        </div>
      </div>

      {/* Explicit Memory Creation Modal */}
      {memoryDraft && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          onClick={() => setMemoryDraft(null)}
        >
          <form
            onSubmit={handleSaveMemory}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg space-y-4 rounded-xl border border-[#1E2634] bg-[#11151D] p-5 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-[#E8ECF4]">
                Save Explicit Memory
              </h3>
              <button
                type="button"
                onClick={() => setMemoryDraft(null)}
                className="rounded p-1 text-[#858FA3] hover:text-[#E8ECF4]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-[#858FA3]">
              ATLAS never saves conversations into long-term memory automatically. Review and edit
              what you want persisted.
            </p>
            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-[#858FA3]">Category</label>
                <select
                  value={memoryDraft.category}
                  onChange={(e) =>
                    setMemoryDraft({
                      ...memoryDraft,
                      category: e.target.value as MemoryCategory,
                    })
                  }
                  className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-2 text-sm text-[#E8ECF4]"
                >
                  <option value="summary">Conversation summary</option>
                  <option value="fact">Fact</option>
                  <option value="preference">User preference</option>
                  <option value="instruction">Instruction</option>
                  <option value="project">Project note</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#858FA3]">Title</label>
                <input
                  type="text"
                  required
                  value={memoryDraft.title}
                  onChange={(e) => setMemoryDraft({ ...memoryDraft, title: e.target.value })}
                  className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-2 text-sm text-[#E8ECF4]"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#858FA3]">Content</label>
                <textarea
                  rows={5}
                  required
                  value={memoryDraft.content}
                  onChange={(e) => setMemoryDraft({ ...memoryDraft, content: e.target.value })}
                  className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-2 text-sm text-[#E8ECF4]"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setMemoryDraft(null)}
                className="rounded-lg border border-[#1E2634] bg-[#171D27] px-4 py-2 text-xs font-medium text-[#E8ECF4]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={memorySaving}
                className="rounded-lg bg-[#648BFF] px-4 py-2 text-xs font-semibold text-[#090B10] hover:bg-[#7A9CFF] disabled:opacity-50"
              >
                {memorySaving ? 'Saving...' : 'Save Memory'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
