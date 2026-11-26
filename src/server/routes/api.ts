import { Router, type NextFunction, type Request, type Response } from 'express';
import type { AgentId } from '../../shared/types.ts';
import { listActivity } from '../services/activityService.ts';
import { agentRegistry } from '../services/agentRegistry.ts';
import {
  createConversation,
  deleteConversation,
  getConversationById,
  listConversations,
  listMessages,
  updateConversation,
} from '../services/conversationService.ts';
import { getDashboardSummary } from '../services/dashboardService.ts';
import {
  isGeminiConfigured,
  planTaskWithGemini,
  streamConversationTurn,
} from '../services/geminiService.ts';
import { getLocalAgentBridgeStatus } from '../services/localAgentBridge.ts';
import {
  createMemory,
  deleteMemory,
  listMemories,
  updateMemory,
} from '../services/memoryService.ts';
import {
  createProject,
  deleteProject,
  getProjectById,
  listProjects,
  updateProject,
} from '../services/projectService.ts';
import {
  discoverOmegaCatalog,
  generateOmegaImage,
  listOmegaCatalog,
  listOmegaTestHistory,
  testOmegaEndpoint,
  verifyCoreOmegaEndpoints,
} from '../services/providers/providerAdapters/omegaTechAdapter.ts';
import { listProviderHealthHistory } from '../services/providers/providerHealthService.ts';
import {
  activateVaultSecret,
  addProviderKey,
  deleteProviderKey,
  getProviderKeyRecord,
  getVaultStatus,
  listProviderKeys,
  updateProviderKey,
  verifyVaultRoundtrip,
} from '../services/providers/providerKeyVault.ts';
import {
  getProviderOverview,
  refreshAllConfiguredModels,
  refreshProviderModels,
  testKeylessProviderConnection,
  testProviderKeyConnection,
  verifyProviderConnection,
} from '../services/providers/providerManager.ts';
import {
  ensureInitialModelsSeeded,
  listModels,
  registerManualModel,
} from '../services/providers/providerModelCatalog.ts';
import {
  PRIORITY_PROVIDER_IDS,
  createCustomProvider,
  deleteCustomProvider,
  ensureProvidersSeeded,
  listProviders,
  updateProviderConfig,
} from '../services/providers/providerRegistry.ts';
import {
  VALID_TASK_TYPES,
  ensureRoutesSeeded,
  listRouteConfigs,
  previewRoute,
  updateRouteConfig,
} from '../services/providers/providerRouter.ts';
import { listProviderUsageSummaries } from '../services/providers/providerUsageService.ts';
import { getSettings, updateSettings } from '../services/settingsService.ts';
import {
  createTask,
  deleteTask,
  getTaskHistory,
  listTasks,
  updateTask,
} from '../services/taskService.ts';
import {
  approveToolExecution,
  listToolExecutions,
  listWorkspaceDirectory,
  rejectToolExecution,
  runOrQueueTool,
} from '../services/toolExecutionService.ts';
import { toolRegistry } from '../services/toolRegistry.ts';
import { AppError, ValidationError } from '../utils/errors.ts';
import { createRateLimiter } from '../utils/rateLimit.ts';
import { optionalString, requireEnum, requireNonEmptyString } from '../utils/validation.ts';

const VALID_AGENTS = ['core', 'research', 'coding', 'system'] as const;
const VALID_ROUTING_MODES = ['auto', 'manual'] as const;

export function createApiRouter(): Router {
  ensureProvidersSeeded();
  ensureRoutesSeeded();
  ensureInitialModelsSeeded();

  const router = Router();

  const generalLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 240,
    message: 'Too many API requests. Please wait a moment before retrying.',
  });

  const aiLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 30,
    message: 'AI generation rate limit reached. Please wait a few seconds.',
  });

  router.use(generalLimiter);

  const asyncHandler =
    (fn: (req: Request, res: Response, next: NextFunction) => Promise<void> | void) =>
    (req: Request, res: Response, next: NextFunction) => {
      Promise.resolve(fn(req, res, next)).catch(next);
    };

  // Health & System
  router.get('/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'atlas-backend',
      version: '0.2.1',
      geminiConfigured: isGeminiConfigured(),
      vaultConfigured: getVaultStatus().configured,
      timestamp: new Date().toISOString(),
    });
  });

  // Vault Activation & Verification
  router.get(
    '/vault/status',
    asyncHandler((_req, res) => {
      res.json(getVaultStatus());
    })
  );

  router.post(
    '/vault/activate',
    asyncHandler((_req, res) => {
      res.status(201).json(activateVaultSecret());
    })
  );

  router.post(
    '/vault/verify',
    asyncHandler((_req, res) => {
      res.json(verifyVaultRoundtrip());
    })
  );

  router.get(
    '/dashboard',
    asyncHandler((_req, res) => {
      res.json(getDashboardSummary());
    })
  );

  // Agents
  router.get('/agents', (_req, res) => {
    res.json(agentRegistry.list());
  });

  // Providers, Key Vault, Models, Routing, Health & Usage
  router.get(
    '/providers/overview',
    asyncHandler((_req, res) => {
      res.json({
        overview: getProviderOverview(),
        providers: listProviders(),
      });
    })
  );

  router.get(
    '/providers/health',
    asyncHandler((req, res) => {
      res.json(
        listProviderHealthHistory({
          providerId: typeof req.query.providerId === 'string' ? req.query.providerId : undefined,
          limit: typeof req.query.limit === 'string' ? Number(req.query.limit) : 100,
        })
      );
    })
  );

  router.get(
    '/providers/usage',
    asyncHandler((_req, res) => {
      res.json(listProviderUsageSummaries());
    })
  );

  router.post(
    '/providers/discover-all',
    aiLimiter,
    asyncHandler(async (_req, res) => {
      const result = await refreshAllConfiguredModels();
      res.json(result);
    })
  );

  router.post(
    '/providers/verify-priority',
    aiLimiter,
    asyncHandler(async (_req, res) => {
      const results = [];
      for (const providerId of PRIORITY_PROVIDER_IDS) {
        results.push(await verifyProviderConnection(providerId));
      }
      res.json({
        results,
        verifiedAt: new Date().toISOString(),
      });
    })
  );

  router.get(
    '/providers',
    asyncHandler((_req, res) => {
      res.json(listProviders());
    })
  );

  router.post(
    '/providers',
    asyncHandler((req, res) => {
      const created = createCustomProvider(req.body ?? {});
      res.status(201).json(created);
    })
  );

  router.patch(
    '/providers/:id',
    asyncHandler((req, res) => {
      const updated = updateProviderConfig(req.params.id, req.body ?? {});
      res.json(updated);
    })
  );

  router.delete(
    '/providers/:id',
    asyncHandler((req, res) => {
      deleteCustomProvider(req.params.id);
      res.json({ deleted: true });
    })
  );

  router.post(
    '/providers/:id/test',
    aiLimiter,
    asyncHandler(async (req, res) => {
      const result = await testKeylessProviderConnection(req.params.id);
      res.json(result);
    })
  );

  router.post(
    '/providers/:id/verify',
    aiLimiter,
    asyncHandler(async (req, res) => {
      const result = await verifyProviderConnection(req.params.id, {
        keyId: optionalString(req.body?.keyId, 'keyId', 120),
        modelId: optionalString(req.body?.modelId, 'modelId', 200),
      });
      res.json(result);
    })
  );

  router.post(
    '/providers/:id/discover',
    aiLimiter,
    asyncHandler(async (req, res) => {
      const result = await refreshProviderModels(req.params.id);
      res.json(result);
    })
  );

  router.get(
    '/providers/:id/keys',
    asyncHandler((req, res) => {
      res.json(listProviderKeys(req.params.id));
    })
  );

  router.post(
    '/providers/:id/keys',
    asyncHandler((req, res) => {
      const record = addProviderKey({
        providerId: req.params.id,
        label: req.body?.label,
        secret: req.body?.secret,
        ownerType: req.body?.ownerType,
        priority: req.body?.priority,
        isPreferred: req.body?.isPreferred,
        expiresAt: req.body?.expiresAt,
        notes: req.body?.notes,
      });
      res.status(201).json(record);
    })
  );

  router.patch(
    '/providers/:id/keys/:keyId',
    asyncHandler((req, res) => {
      const existing = getProviderKeyRecord(req.params.keyId);
      if (existing.providerId !== req.params.id) {
        throw new ValidationError('Key does not belong to the specified provider.');
      }
      const updated = updateProviderKey(req.params.keyId, req.body ?? {});
      res.json(updated);
    })
  );

  router.delete(
    '/providers/:id/keys/:keyId',
    asyncHandler((req, res) => {
      const existing = getProviderKeyRecord(req.params.keyId);
      if (existing.providerId !== req.params.id) {
        throw new ValidationError('Key does not belong to the specified provider.');
      }
      deleteProviderKey(req.params.keyId);
      res.json({ deleted: true });
    })
  );

  router.post(
    '/providers/:id/keys/:keyId/test',
    aiLimiter,
    asyncHandler(async (req, res) => {
      const result = await testProviderKeyConnection(req.params.id, req.params.keyId);
      res.json(result);
    })
  );

  // Models
  router.get(
    '/models',
    asyncHandler((req, res) => {
      res.json(
        listModels({
          providerId: typeof req.query.providerId === 'string' ? req.query.providerId : undefined,
          freeOnly: req.query.freeOnly === 'true',
          capability: typeof req.query.capability === 'string' ? req.query.capability : undefined,
          search: typeof req.query.search === 'string' ? req.query.search : undefined,
        })
      );
    })
  );

  router.post(
    '/models',
    asyncHandler((req, res) => {
      const created = registerManualModel(req.body ?? {});
      res.status(201).json(created);
    })
  );

  // Routing Policies & Preview
  router.get(
    '/routes',
    asyncHandler((_req, res) => {
      res.json(listRouteConfigs());
    })
  );

  router.patch(
    '/routes/:taskType',
    asyncHandler((req, res) => {
      const updated = updateRouteConfig(req.params.taskType, req.body ?? {});
      res.json(updated);
    })
  );

  router.post(
    '/ai/route/preview',
    asyncHandler((req, res) => {
      const taskType =
        req.body?.taskType !== undefined
          ? requireEnum(req.body.taskType, VALID_TASK_TYPES, 'taskType')
          : 'general';
      const mode =
        req.body?.mode !== undefined
          ? requireEnum(req.body.mode, VALID_ROUTING_MODES, 'mode')
          : undefined;
      res.json(
        previewRoute({
          taskType,
          mode,
          preferredProviderId: optionalString(req.body?.preferredProviderId, 'preferredProviderId', 120),
          preferredModelId: optionalString(req.body?.preferredModelId, 'preferredModelId', 200),
          preferredKeyId: optionalString(req.body?.preferredKeyId, 'preferredKeyId', 120),
          requiresTools: req.body?.requiresTools === true,
          requiresStreaming: req.body?.requiresStreaming === true,
          requiresVision: req.body?.requiresVision === true,
        })
      );
    })
  );

  // OmegaTech Public API Explorer & Image Studio
  router.get(
    '/omega/catalog',
    asyncHandler((req, res) => {
      res.json(
        listOmegaCatalog({
          category: typeof req.query.category === 'string' ? req.query.category : undefined,
          capabilityType:
            typeof req.query.capabilityType === 'string' ? req.query.capabilityType : undefined,
          search: typeof req.query.search === 'string' ? req.query.search : undefined,
        })
      );
    })
  );

  router.post(
    '/omega/catalog/refresh',
    aiLimiter,
    asyncHandler(async (_req, res) => {
      const result = await discoverOmegaCatalog();
      res.json(result);
    })
  );

  router.get(
    '/omega/tests',
    asyncHandler((req, res) => {
      res.json(
        listOmegaTestHistory(
          typeof req.query.route === 'string' ? req.query.route : undefined,
          typeof req.query.limit === 'string' ? Number(req.query.limit) : 50
        )
      );
    })
  );

  router.post(
    '/omega/test',
    aiLimiter,
    asyncHandler(async (req, res) => {
      const result = await testOmegaEndpoint({
        route: req.body?.route,
        method: typeof req.body?.method === 'string' ? req.body.method : 'POST',
        params:
          req.body?.params && typeof req.body.params === 'object' ? req.body.params : {},
      });
      res.json(result);
    })
  );

  router.post(
    '/omega/verify-core',
    aiLimiter,
    asyncHandler(async (_req, res) => {
      const results = await verifyCoreOmegaEndpoints();
      res.json({
        results,
        verifiedAt: new Date().toISOString(),
      });
    })
  );

  router.post(
    '/omega/images/generate',
    aiLimiter,
    asyncHandler(async (req, res) => {
      const result = await generateOmegaImage({
        prompt: req.body?.prompt,
        ratio: req.body?.ratio,
      });
      res.json(result);
    })
  );

  router.post(
    '/omega/images/save',
    asyncHandler(async (req, res) => {
      const imageUrl = requireNonEmptyString(req.body?.imageUrl, 'imageUrl', 2000);
      const targetPath =
        optionalString(req.body?.path, 'path', 300) ||
        `images/omega-${Date.now()}.png`;
      const record = await runOrQueueTool({
        toolName: 'save_workspace_image',
        args: { imageUrl, path: targetPath },
        agentId: 'system',
      });
      res.status(record.status === 'pending_approval' ? 202 : 200).json(record);
    })
  );

  // Conversations & Messages
  router.get(
    '/conversations',
    asyncHandler((_req, res) => {
      res.json(listConversations(100));
    })
  );

  router.post(
    '/conversations',
    asyncHandler((req, res) => {
      const conversation = createConversation({
        title: req.body?.title,
        agentId: req.body?.agentId,
        projectId: req.body?.projectId,
        routingMode: req.body?.routingMode,
        preferredProviderId: req.body?.preferredProviderId,
        preferredModelId: req.body?.preferredModelId,
        preferredKeyId: req.body?.preferredKeyId,
      });
      res.status(201).json(conversation);
    })
  );

  router.get(
    '/conversations/:id',
    asyncHandler((req, res) => {
      res.json(getConversationById(req.params.id));
    })
  );

  router.patch(
    '/conversations/:id',
    asyncHandler((req, res) => {
      const updated = updateConversation(req.params.id, {
        title: req.body?.title,
        agentId: req.body?.agentId,
        projectId: req.body?.projectId,
        routingMode: req.body?.routingMode,
        preferredProviderId: req.body?.preferredProviderId,
        preferredModelId: req.body?.preferredModelId,
        preferredKeyId: req.body?.preferredKeyId,
      });
      res.json(updated);
    })
  );

  router.delete(
    '/conversations/:id',
    asyncHandler((req, res) => {
      deleteConversation(req.params.id);
      res.json({ deleted: true });
    })
  );

  router.get(
    '/conversations/:id/messages',
    asyncHandler((req, res) => {
      res.json(listMessages(req.params.id));
    })
  );

  // Streaming Multi-Provider Chat Turn (SSE)
  router.post(
    '/conversations/:id/chat',
    aiLimiter,
    asyncHandler(async (req, res) => {
      const conversationId = req.params.id;
      const regenerateLast = req.body?.regenerateLast === true;
      const agentId: AgentId | undefined =
        req.body?.agentId !== undefined
          ? requireEnum(req.body.agentId, VALID_AGENTS, 'agentId')
          : undefined;

      const routingMode =
        req.body?.routingMode !== undefined
          ? requireEnum(req.body.routingMode, VALID_ROUTING_MODES, 'routingMode')
          : undefined;
      const providerId =
        req.body?.providerId !== undefined
          ? optionalString(req.body.providerId, 'providerId', 120)
          : undefined;
      const modelId =
        req.body?.modelId !== undefined
          ? optionalString(req.body.modelId, 'modelId', 200)
          : undefined;
      const keyId =
        req.body?.keyId !== undefined
          ? optionalString(req.body.keyId, 'keyId', 120)
          : undefined;

      let userText: string | undefined;
      if (!regenerateLast) {
        userText = requireNonEmptyString(req.body?.message, 'message', 16000);
      }

      getConversationById(conversationId);

      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders();

      const abortController = new AbortController();
      res.on('close', () => {
        if (!res.writableEnded) {
          abortController.abort();
        }
      });

      const sendEvent = (event: string, data: unknown) => {
        if (res.writableEnded) return;
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };

      await streamConversationTurn({
        conversationId,
        userText,
        regenerateLast,
        agentId,
        routingMode,
        providerId,
        modelId,
        keyId,
        signal: abortController.signal,
        callbacks: {
          onAssistantMessageCreated: (msg) => sendEvent('message_start', msg),
          onTextDelta: (delta, fullText) => sendEvent('delta', { delta, fullText }),
          onToolExecution: (execution) => sendEvent('tool_execution', execution),
          onComplete: (msg) => {
            sendEvent('done', msg);
            if (!res.writableEnded) res.end();
          },
          onError: (message, msg) => {
            sendEvent('error', { message, msg });
            if (!res.writableEnded) res.end();
          },
        },
      });
    })
  );

  // Tasks
  router.get(
    '/tasks',
    asyncHandler((req, res) => {
      res.json(
        listTasks({
          status: typeof req.query.status === 'string' ? req.query.status : undefined,
          priority: typeof req.query.priority === 'string' ? req.query.priority : undefined,
          projectId: typeof req.query.projectId === 'string' ? req.query.projectId : undefined,
        })
      );
    })
  );

  router.post(
    '/tasks',
    asyncHandler((req, res) => {
      const task = createTask({
        title: req.body?.title,
        description: req.body?.description,
        priority: req.body?.priority,
        status: req.body?.status,
        projectId: req.body?.projectId,
        agentId: req.body?.agentId,
      });
      res.status(201).json(task);
    })
  );

  router.patch(
    '/tasks/:id',
    asyncHandler((req, res) => {
      const task = updateTask(req.params.id, {
        title: req.body?.title,
        description: req.body?.description,
        priority: req.body?.priority,
        status: req.body?.status,
        projectId: req.body?.projectId,
        agentId: req.body?.agentId,
      });
      res.json(task);
    })
  );

  router.delete(
    '/tasks/:id',
    asyncHandler((req, res) => {
      deleteTask(req.params.id);
      res.json({ deleted: true });
    })
  );

  router.get(
    '/tasks/:id/history',
    asyncHandler((req, res) => {
      res.json(getTaskHistory(req.params.id));
    })
  );

  router.post(
    '/tasks/:id/plan',
    aiLimiter,
    asyncHandler(async (req, res) => {
      const result = await planTaskWithGemini(req.params.id);
      res.json(result);
    })
  );

  // Projects
  router.get(
    '/projects',
    asyncHandler((_req, res) => {
      res.json(listProjects(100));
    })
  );

  router.get(
    '/projects/:id',
    asyncHandler((req, res) => {
      const project = getProjectById(req.params.id);
      const tasks = listTasks({ projectId: project.id });
      const memories = listMemories({ projectId: project.id });
      const conversations = listConversations(100).filter((c) => c.projectId === project.id);
      res.json({ project, tasks, memories, conversations });
    })
  );

  router.post(
    '/projects',
    asyncHandler((req, res) => {
      const project = createProject({
        name: req.body?.name,
        description: req.body?.description,
        status: req.body?.status,
        notes: req.body?.notes,
      });
      res.status(201).json(project);
    })
  );

  router.patch(
    '/projects/:id',
    asyncHandler((req, res) => {
      const project = updateProject(req.params.id, {
        name: req.body?.name,
        description: req.body?.description,
        status: req.body?.status,
        notes: req.body?.notes,
      });
      res.json(project);
    })
  );

  router.delete(
    '/projects/:id',
    asyncHandler((req, res) => {
      deleteProject(req.params.id);
      res.json({ deleted: true });
    })
  );

  // Memories
  router.get(
    '/memories',
    asyncHandler((req, res) => {
      res.json(
        listMemories({
          category: typeof req.query.category === 'string' ? req.query.category : undefined,
          projectId: typeof req.query.projectId === 'string' ? req.query.projectId : undefined,
          search: typeof req.query.search === 'string' ? req.query.search : undefined,
        })
      );
    })
  );

  router.post(
    '/memories',
    asyncHandler((req, res) => {
      const memory = createMemory({
        category: req.body?.category,
        title: req.body?.title,
        content: req.body?.content,
        projectId: req.body?.projectId,
        sourceConversationId: req.body?.sourceConversationId,
      });
      res.status(201).json(memory);
    })
  );

  router.patch(
    '/memories/:id',
    asyncHandler((req, res) => {
      const memory = updateMemory(req.params.id, {
        category: req.body?.category,
        title: req.body?.title,
        content: req.body?.content,
        projectId: req.body?.projectId,
      });
      res.json(memory);
    })
  );

  router.delete(
    '/memories/:id',
    asyncHandler((req, res) => {
      deleteMemory(req.params.id);
      res.json({ deleted: true });
    })
  );

  // Tools & Workspace Inspector
  router.get(
    '/tools',
    asyncHandler((_req, res) => {
      const settings = getSettings();
      res.json(toolRegistry.listDefinitions(settings.tools.enabledTools));
    })
  );

  router.get(
    '/tools/workspace',
    asyncHandler((_req, res) => {
      res.json(listWorkspaceDirectory());
    })
  );

  router.get(
    '/tools/executions',
    asyncHandler((req, res) => {
      res.json(
        listToolExecutions({
          status: typeof req.query.status === 'string' ? req.query.status : undefined,
          limit: typeof req.query.limit === 'string' ? Number(req.query.limit) : 100,
        })
      );
    })
  );

  router.post(
    '/tools/execute',
    asyncHandler(async (req, res) => {
      const toolName = requireNonEmptyString(req.body?.toolName, 'toolName', 80);
      const args = req.body?.args;
      if (args !== undefined && (typeof args !== 'object' || args === null || Array.isArray(args))) {
        throw new ValidationError('args must be a JSON object.');
      }
      const record = await runOrQueueTool({
        toolName,
        args: (args as Record<string, unknown>) ?? {},
        agentId: 'system',
      });
      res.status(record.status === 'pending_approval' ? 202 : 200).json(record);
    })
  );

  router.post(
    '/tools/executions/:id/approve',
    asyncHandler(async (req, res) => {
      const record = await approveToolExecution(req.params.id);
      res.json(record);
    })
  );

  router.post(
    '/tools/executions/:id/reject',
    asyncHandler((req, res) => {
      const reason = optionalString(req.body?.reason, 'reason', 300) ?? undefined;
      const record = rejectToolExecution(req.params.id, reason);
      res.json(record);
    })
  );

  // Activity Log
  router.get(
    '/activity',
    asyncHandler((req, res) => {
      res.json(
        listActivity({
          limit: typeof req.query.limit === 'string' ? Number(req.query.limit) : 150,
          eventType: typeof req.query.eventType === 'string' ? req.query.eventType : undefined,
          severity: typeof req.query.severity === 'string' ? req.query.severity : undefined,
          search: typeof req.query.search === 'string' ? req.query.search : undefined,
        })
      );
    })
  );

  // Settings
  router.get(
    '/settings',
    asyncHandler((_req, res) => {
      res.json(getSettings());
    })
  );

  router.patch(
    '/settings',
    asyncHandler((req, res) => {
      const updated = updateSettings(req.body);
      res.json(updated);
    })
  );

  // Local Agent Bridge Contract
  router.get(
    '/local-agent',
    asyncHandler((_req, res) => {
      res.json(getLocalAgentBridgeStatus());
    })
  );

  // Error handler for /api/*
  router.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof AppError) {
      res.status(err.statusCode).json({
        error: err.message,
        code: err.code,
      });
      return;
    }

    const isProd = process.env.NODE_ENV === 'production';
    const message =
      isProd || !(err instanceof Error)
        ? 'Internal server error.'
        : err.message || 'Unexpected server error.';
    console.error('[ATLAS API Error]', err);
    res.status(500).json({
      error: message,
      code: 'INTERNAL_ERROR',
    });
  });

  return router;
}
