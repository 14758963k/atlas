import type { DashboardSummary } from '../../shared/types.ts';
import { checkDatabaseHealth, getDb } from '../db/database.ts';
import { listActivity } from './activityService.ts';
import { isGeminiConfigured } from './geminiService.ts';
import { getLocalAgentBridgeStatus } from './localAgentBridge.ts';
import { listProjects } from './projectService.ts';
import { getProviderOverview } from './providers/providerManager.ts';
import { getSettings } from './settingsService.ts';
import { listWorkspaceDirectory } from './toolExecutionService.ts';
import { toolRegistry } from './toolRegistry.ts';

export function getDashboardSummary(): DashboardSummary {
  const db = getDb();
  const settings = getSettings();
  const dbHealth = checkDatabaseHealth();
  const geminiOk = isGeminiConfigured();
  const bridge = getLocalAgentBridgeStatus();
  const providerOverview = getProviderOverview();

  const totalConversations = (
    db.prepare('SELECT COUNT(*) AS count FROM conversations').get() as { count: number }
  ).count;
  const totalMessages = (
    db.prepare('SELECT COUNT(*) AS count FROM messages').get() as { count: number }
  ).count;
  const completedTasks = (
    db
      .prepare("SELECT COUNT(*) AS count FROM tasks WHERE status = 'completed'")
      .get() as { count: number }
  ).count;
  const pendingTasks = (
    db
      .prepare("SELECT COUNT(*) AS count FROM tasks WHERE status != 'completed'")
      .get() as { count: number }
  ).count;
  const awaitingApprovalTools = (
    db
      .prepare("SELECT COUNT(*) AS count FROM tool_executions WHERE status = 'pending_approval'")
      .get() as { count: number }
  ).count;
  const totalMemories = (
    db.prepare('SELECT COUNT(*) AS count FROM memories').get() as { count: number }
  ).count;
  const totalProjects = (
    db.prepare('SELECT COUNT(*) AS count FROM projects').get() as { count: number }
  ).count;

  const toolDefs = toolRegistry.listDefinitions(settings.tools.enabledTools);
  const workspaceEntries = listWorkspaceDirectory();
  const workspaceFilesCount = workspaceEntries.filter((e) => e.type === 'file').length;
  const anyProviderReady = geminiOk || providerOverview.configuredProviders > 0;

  return {
    agentStatus: anyProviderReady ? 'ready' : 'missing_api_key',
    activeModel: providerOverview.defaultModelId || settings.ai.model,
    totalConversations,
    totalMessages,
    completedTasks,
    pendingTasks,
    awaitingApprovalTools,
    availableTools: toolDefs.length,
    enabledTools: toolDefs.filter((t) => t.enabled).length,
    totalMemories,
    totalProjects,
    recentActivity: listActivity({ limit: 8 }),
    recentProjects: listProjects(5),
    systemHealth: {
      database: dbHealth,
      geminiApi: {
        ok: anyProviderReady,
        label: geminiOk
          ? `${providerOverview.configuredProviders} providers ready (${settings.ai.model})`
          : providerOverview.configuredProviders > 0
            ? `${providerOverview.configuredProviders} provider(s) active`
            : 'API key missing',
      },
      workspace: {
        ok: true,
        label: `Confined sandbox (${workspaceFilesCount} files)`,
        fileCount: workspaceFilesCount,
      },
      localBridge: {
        connected: bridge.connected,
        label: 'Disconnected',
      },
    },
  };
}
