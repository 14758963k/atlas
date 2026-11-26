import type {
  AgentId,
  ChatMessage,
  ConversationMode,
  FallbackEventRecord,
  MessageTokenUsage,
  RoutingTaskType,
  ToolExecutionRecord,
} from '../../shared/types.ts';
import { AppError } from '../utils/errors.ts';
import { recordActivity } from './activityService.ts';
import { agentRegistry } from './agentRegistry.ts';
import {
  createMessageRecord,
  deleteMessageById,
  getConversationById,
  listMessages,
  updateConversation,
  updateMessageRecord,
} from './conversationService.ts';
import { listMemories } from './memoryService.ts';
import { getProjectById } from './projectService.ts';
import { executeWithFallback } from './providers/providerFallbackService.ts';
import { resolveActiveCredentialsForProvider } from './providers/providerKeyVault.ts';
import { resolveRoutingPlan, type RoutingCandidate } from './providers/providerRouter.ts';
import type { NormalizedMessage } from './providers/providerTypes.ts';
import { getSettings } from './settingsService.ts';
import { addTaskHistory, getTaskById, updateTask } from './taskService.ts';
import { runOrQueueTool } from './toolExecutionService.ts';
import { toolRegistry } from './toolRegistry.ts';

export function isGeminiConfigured(): boolean {
  if (process.env.GEMINI_API_KEY?.trim()) return true;
  try {
    return resolveActiveCredentialsForProvider('gemini').length > 0;
  } catch {
    return false;
  }
}

function agentToTaskType(agentId: AgentId): RoutingTaskType {
  if (agentId === 'coding') return 'coding';
  if (agentId === 'research') return 'research';
  if (agentId === 'system') return 'tool_calling';
  return 'general';
}

function detectOperationMode(
  text: string,
  toolExecutions: ToolExecutionRecord[]
): ConversationMode {
  if (toolExecutions.some((t) => t.status === 'pending_approval')) {
    return 'tool_request';
  }
  if (toolExecutions.some((t) => t.status === 'completed' || t.status === 'failed')) {
    return 'tool_result';
  }
  const lower = text.toLowerCase();
  if (
    /\b(plan|step 1|1\.|roadmap|phases|checklist|approach)\b/.test(lower) &&
    text.includes('\n')
  ) {
    return 'plan';
  }
  return 'answer';
}

export interface StreamTurnCallbacks {
  onAssistantMessageCreated: (msg: ChatMessage) => void;
  onTextDelta: (delta: string, fullText: string) => void;
  onToolExecution: (execution: ToolExecutionRecord) => void;
  onComplete: (msg: ChatMessage) => void;
  onError: (message: string, msg?: ChatMessage) => void;
}

export async function streamConversationTurn(options: {
  conversationId: string;
  userText?: string;
  regenerateLast?: boolean;
  agentId?: AgentId;
  routingMode?: 'auto' | 'manual';
  providerId?: string | null;
  modelId?: string | null;
  keyId?: string | null;
  signal: AbortSignal;
  callbacks: StreamTurnCallbacks;
}): Promise<void> {
  const { conversationId, signal, callbacks } = options;
  const conversation = getConversationById(conversationId);
  const settings = getSettings();
  const activeAgentId = options.agentId ?? conversation.agentId ?? settings.agents.defaultAgentId;

  if (activeAgentId !== conversation.agentId) {
    updateConversation(conversationId, { agentId: activeAgentId });
  }

  const agent = agentRegistry.get(activeAgentId);

  let history = listMessages(conversationId);
  if (options.regenerateLast) {
    const last = history[history.length - 1];
    if (last && last.role === 'assistant') {
      deleteMessageById(last.id);
      history = listMessages(conversationId);
    }
  } else if (options.userText && options.userText.trim().length > 0) {
    const trimmed = options.userText.trim();
    createMessageRecord({
      conversationId,
      role: 'user',
      content: trimmed,
      agentId: activeAgentId,
      status: 'complete',
      mode: 'answer',
    });

    if (conversation.title === 'New conversation' && history.length === 0) {
      const autoTitle = trimmed.replace(/\s+/g, ' ').slice(0, 54);
      updateConversation(conversationId, {
        title: trimmed.length > 54 ? `${autoTitle}...` : autoTitle,
      });
    }
    history = listMessages(conversationId);
  }

  const assistantMsg = createMessageRecord({
    conversationId,
    role: 'assistant',
    content: '',
    agentId: activeAgentId,
    status: 'streaming',
    mode: 'answer',
  });
  callbacks.onAssistantMessageCreated(assistantMsg);

  const accumulatedToolExecutions: ToolExecutionRecord[] = [];
  let accumulatedText = '';
  const turnStarted = performance.now();

  let usedProviderId: string | null = null;
  let usedModelId: string | null = null;
  let usedKeyLabel: string | null = null;
  let fallbackEvents: FallbackEventRecord[] = [];
  let aggregatedTokens: MessageTokenUsage = {
    promptTokens: null,
    completionTokens: null,
    totalTokens: null,
    reported: false,
  };

  try {
    const effectiveMode = options.routingMode ?? conversation.routingMode ?? 'auto';
    const effectiveProviderId =
      options.providerId !== undefined
        ? options.providerId
        : effectiveMode === 'manual'
          ? conversation.preferredProviderId
          : undefined;
    const effectiveModelId =
      options.modelId !== undefined
        ? options.modelId
        : effectiveMode === 'manual'
          ? conversation.preferredModelId
          : undefined;
    const effectiveKeyId =
      options.keyId !== undefined
        ? options.keyId
        : effectiveMode === 'manual'
          ? conversation.preferredKeyId
          : undefined;

    const { config, candidates } = resolveRoutingPlan({
      taskType: agentToTaskType(activeAgentId),
      mode: effectiveMode,
      preferredProviderId: effectiveProviderId,
      preferredModelId: effectiveModelId,
      preferredKeyId: effectiveKeyId,
      requiresStreaming: settings.ai.streamResponses,
    });

    const systemSections: string[] = [
      settings.ai.systemInstruction,
      '',
      `--- ACTIVE AGENT PROFILE ---`,
      `Agent: ${agent.name} (${agent.role})`,
      agent.systemInstruction,
      '',
      `--- ENVIRONMENT CONTEXT ---`,
      `Operator: ${settings.profile.name} (${settings.profile.role})`,
      `Preferred Timezone: ${settings.profile.timezone}`,
      `Windows Local Agent Bridge: DISCONNECTED (v0.2.0 architecture contract only).`,
    ];

    if (conversation.projectId) {
      try {
        const project = getProjectById(conversation.projectId);
        systemSections.push(
          '',
          `--- LINKED PROJECT ---`,
          `Project: ${project.name} (Status: ${project.status})`,
          project.description ? `Description: ${project.description}` : '',
          project.notes ? `Notes:\n${project.notes.slice(0, 2000)}` : ''
        );
      } catch {
        // Project may have been deleted
      }
    }

    if (settings.ai.includeMemoryContext) {
      const allMemories = listMemories();
      const relevant = allMemories
        .filter(
          (m) =>
            !conversation.projectId ||
            m.projectId === null ||
            m.projectId === conversation.projectId
        )
        .slice(0, 15);
      if (relevant.length > 0) {
        systemSections.push('', '--- PERSISTENT USER MEMORY ---');
        for (const mem of relevant) {
          systemSections.push(`[${mem.category}] ${mem.title}: ${mem.content}`);
        }
      }
    }

    const normalizedMessages: NormalizedMessage[] = history
      .filter((m) => m.id !== assistantMsg.id && m.content.trim().length > 0 && m.role !== 'system')
      .slice(-24)
      .map((m) => ({
        role: m.role === 'user' ? 'user' : 'assistant',
        content: m.content,
      }));

    const functionDeclarations = toolRegistry.getGeminiDeclarations(
      agent.allowedTools,
      settings.tools.enabledTools
    );
    const systemInstructionText = systemSections.filter(Boolean).join('\n');
    const thinkingLevel = settings.ai.thinkingLevel || agent.preferredThinkingLevel;

    const maxToolRounds = 4;
    let lockedRoundCandidate: RoutingCandidate | null = null;

    for (let round = 0; round < maxToolRounds; round++) {
      if (signal.aborted) break;

      const roundCandidates: RoutingCandidate[] = lockedRoundCandidate ? [lockedRoundCandidate] : candidates;
      const allowRoundFallback =
        !lockedRoundCandidate && (effectiveMode === 'auto' || config.fallbackEnabled);

      const execution = await executeWithFallback({
        candidates: roundCandidates,
        allowFallback: allowRoundFallback,
        baseRequest: {
          systemInstruction: systemInstructionText,
          messages: normalizedMessages,
          tools: functionDeclarations.length > 0 ? functionDeclarations : undefined,
          stream: settings.ai.streamResponses,
          thinkingLevel,
          signal,
        },
        streamHandlers: {
          onTextDelta: (delta: string) => {
            if (signal.aborted) return;
            accumulatedText += delta;
            updateMessageRecord(assistantMsg.id, { content: accumulatedText });
            callbacks.onTextDelta(delta, accumulatedText);
          },
        },
      });

      usedProviderId = execution.provider.id;
      usedModelId = execution.modelId;
      usedKeyLabel = execution.credential.keyLabel;
      if (execution.fallbackEvents.length > 0) {
        fallbackEvents = [...fallbackEvents, ...execution.fallbackEvents];
      }

      // Lock the winning provider/model/key for follow-up tool rounds in this same turn
      const matchedRoundCandidate = roundCandidates.find(
        (c) =>
          c.provider.id === execution.provider.id &&
          c.modelId === execution.modelId &&
          c.credential.keyId === execution.credential.keyId
      );
      lockedRoundCandidate = {
        provider: execution.provider,
        modelId: execution.modelId,
        modelDisplayName: matchedRoundCandidate?.modelDisplayName ?? execution.modelId,
        freeTierStatus: matchedRoundCandidate?.freeTierStatus ?? 'unknown',
        supportsStreaming:
          matchedRoundCandidate?.supportsStreaming ?? execution.provider.supportsStreaming,
        supportsToolCalling:
          matchedRoundCandidate?.supportsToolCalling ?? execution.provider.supportsToolCalling,
        credential: execution.credential,
        reason: 'Active turn provider lock',
      };

      if (execution.response.tokenUsage.reported) {
        aggregatedTokens = {
          promptTokens:
            (aggregatedTokens.promptTokens ?? 0) +
            (execution.response.tokenUsage.promptTokens ?? 0),
          completionTokens:
            (aggregatedTokens.completionTokens ?? 0) +
            (execution.response.tokenUsage.completionTokens ?? 0),
          totalTokens:
            (aggregatedTokens.totalTokens ?? 0) +
            (execution.response.tokenUsage.totalTokens ?? 0),
          reported: true,
        };
      }

      if (signal.aborted) break;

      const pendingCalls = execution.response.toolCalls;
      if (!pendingCalls || pendingCalls.length === 0) {
        break;
      }

      normalizedMessages.push({
        role: 'assistant',
        content: execution.response.text,
        toolCalls: pendingCalls,
        rawGeminiParts: execution.response.rawModelParts,
      });

      let hadApprovalGate = false;

      for (const call of pendingCalls) {
        let toolExec: ToolExecutionRecord;
        try {
          toolExec = await runOrQueueTool({
            toolName: call.name,
            args: call.args,
            conversationId,
            messageId: assistantMsg.id,
            agentId: activeAgentId,
          });
        } catch (toolErr) {
          const errMsg = toolErr instanceof Error ? toolErr.message : 'Tool invocation rejected.';
          normalizedMessages.push({
            role: 'tool',
            toolCallId: call.id,
            toolName: call.name,
            content: JSON.stringify({ status: 'error', error: errMsg }),
          });
          continue;
        }

        accumulatedToolExecutions.push(toolExec);
        callbacks.onToolExecution(toolExec);

        if (toolExec.status === 'pending_approval') {
          hadApprovalGate = true;
          normalizedMessages.push({
            role: 'tool',
            toolCallId: call.id,
            toolName: call.name,
            content: JSON.stringify({
              status: 'pending_approval',
              executionId: toolExec.id,
              message:
                'This write operation requires explicit user approval and has been queued. Do NOT claim the write succeeded yet; inform the user that approval is awaiting their confirmation.',
            }),
          });
        } else if (toolExec.status === 'completed') {
          normalizedMessages.push({
            role: 'tool',
            toolCallId: call.id,
            toolName: call.name,
            content: JSON.stringify({
              status: 'completed',
              durationMs: toolExec.durationMs,
              result: toolExec.result,
            }),
          });
        } else {
          normalizedMessages.push({
            role: 'tool',
            toolCallId: call.id,
            toolName: call.name,
            content: JSON.stringify({
              status: 'failed',
              error: toolExec.errorMessage ?? 'Execution failed.',
            }),
          });
        }
      }

      if (accumulatedText.length > 0 && !accumulatedText.endsWith('\n\n')) {
        const spacer = '\n\n';
        accumulatedText += spacer;
        callbacks.onTextDelta(spacer, accumulatedText);
      }

      if (hadApprovalGate && round >= maxToolRounds - 1) {
        break;
      }
    }

    const finalMode = detectOperationMode(accumulatedText, accumulatedToolExecutions);
    const finalStatus = signal.aborted ? 'stopped' : 'complete';
    const totalLatencyMs = Math.max(1, Math.round(performance.now() - turnStarted));

    const finalized = updateMessageRecord(assistantMsg.id, {
      content:
        accumulatedText ||
        (signal.aborted ? 'Generation stopped by user.' : 'No textual output returned.'),
      status: finalStatus,
      mode: finalMode,
      providerId: usedProviderId,
      modelId: usedModelId,
      keyLabel: usedKeyLabel,
      latencyMs: totalLatencyMs,
      tokenUsage: aggregatedTokens,
      fallbackEvents,
    });

    callbacks.onComplete(finalized);
  } catch (err) {
    if (signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
      const stopped = updateMessageRecord(assistantMsg.id, {
        content: accumulatedText || 'Generation stopped by user.',
        status: 'stopped',
        mode: detectOperationMode(accumulatedText, accumulatedToolExecutions),
        providerId: usedProviderId,
        modelId: usedModelId,
        keyLabel: usedKeyLabel,
        latencyMs: Math.max(1, Math.round(performance.now() - turnStarted)),
        tokenUsage: aggregatedTokens,
        fallbackEvents,
      });
      callbacks.onComplete(stopped);
      return;
    }

    const friendly =
      err instanceof Error ? err.message : 'AI provider execution failed.';
    recordActivity({
      eventType: 'error',
      title: 'AI chat turn failed',
      details: friendly,
      entityType: 'conversation',
      entityId: conversationId,
      severity: 'error',
    });

    const errored = updateMessageRecord(assistantMsg.id, {
      content: accumulatedText,
      status: 'error',
      errorMessage: friendly,
      providerId: usedProviderId,
      modelId: usedModelId,
      keyLabel: usedKeyLabel,
      latencyMs: Math.max(1, Math.round(performance.now() - turnStarted)),
      fallbackEvents,
    });
    callbacks.onError(friendly, errored);
  }
}

export async function planTaskWithGemini(taskId: string): Promise<{
  task: ReturnType<typeof getTaskById>;
  plan: string;
}> {
  const task = getTaskById(taskId);
  const settings = getSettings();

  updateTask(taskId, { status: 'planning' });

  try {
    const { config, candidates } = resolveRoutingPlan({
      taskType: agentToTaskType(task.agentId),
      mode: 'auto',
    });

    const execution = await executeWithFallback({
      candidates,
      allowFallback: config.fallbackEnabled,
      baseRequest: {
        systemInstruction: agentRegistry.get(task.agentId).systemInstruction,
        messages: [
          {
            role: 'user',
            content: [
              `Create a concise, actionable execution plan for this task:`,
              `Title: ${task.title}`,
              `Priority: ${task.priority}`,
              `Assigned Agent: ${task.agentId}`,
              task.description ? `Description: ${task.description}` : '',
              ``,
              `Return clear numbered steps, identify any tools or user approvals required, and note risks or prerequisites.`,
            ]
              .filter(Boolean)
              .join('\n'),
          },
        ],
        stream: false,
        thinkingLevel: 'MEDIUM',
      },
    });

    const plan = execution.response.text?.trim() || 'No plan returned.';
    addTaskHistory({
      taskId,
      eventType: 'ai_plan_generated',
      status: 'planning',
      summary: `Generated execution plan using ${execution.provider.name} (${execution.modelId})`,
      details: plan,
    });

    recordActivity({
      eventType: 'task_updated',
      title: `Generated plan for task: ${task.title}`,
      details: `Provider: ${execution.provider.id} · Model: ${execution.modelId || settings.ai.model}`,
      entityType: 'task',
      entityId: taskId,
      severity: 'success',
    });

    return {
      task: getTaskById(taskId),
      plan,
    };
  } catch (err) {
    const friendly = err instanceof Error ? err.message : 'Task planning failed.';
    addTaskHistory({
      taskId,
      eventType: 'ai_plan_error',
      status: 'failed',
      summary: 'Task planning failed',
      details: friendly,
    });
    updateTask(taskId, { status: 'failed' });
    throw new AppError(friendly, 502, 'AI_PLAN_ERROR');
  }
}
