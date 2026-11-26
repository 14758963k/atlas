import { Menu, MessageSquarePlus, ShieldAlert, User } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type {
  AgentDefinition,
  AgentId,
  AppView,
  AtlasSettings,
  Conversation,
  DashboardSummary,
  MemoryRecord,
  ProjectRecord,
} from './shared/types';
import { api } from './client/api/client';
import { ActivityView } from './client/components/ActivityView';
import { ChatView } from './client/components/ChatView';
import { CommandPalette } from './client/components/CommandPalette';
import { DashboardView } from './client/components/DashboardView';
import { MemoryView } from './client/components/MemoryView';
import { ProjectsView } from './client/components/ProjectsView';
import { ProvidersView } from './client/components/ProvidersView';
import { SettingsView } from './client/components/SettingsView';
import { Sidebar } from './client/components/Sidebar';
import { TasksView } from './client/components/TasksView';
import { ToolsView } from './client/components/ToolsView';

const VIEW_TITLES: Record<AppView, string> = {
  dashboard: 'Dashboard',
  chat: 'Agent Workspace',
  tasks: 'Tasks',
  projects: 'Projects',
  memory: 'Memory',
  tools: 'Tools & Inspector',
  providers: 'Providers & Key Vault',
  activity: 'Activity Log',
  settings: 'Settings',
};

export default function App() {
  const [activeView, setActiveView] = useState<AppView>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);

  const [dashboard, setDashboard] = useState<DashboardSummary | null>(null);
  const [dashboardLoading, setDashboardLoading] = useState(true);
  const [dashboardError, setDashboardError] = useState<string | null>(null);

  const [agents, setAgents] = useState<AgentDefinition[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [memories, setMemories] = useState<MemoryRecord[]>([]);
  const [settings, setSettings] = useState<AtlasSettings | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);

  const refreshCoreData = useCallback(async () => {
    try {
      const [dash, agentList, convoList, projectList, memoryList, currentSettings] =
        await Promise.all([
          api.getDashboard(),
          api.listAgents(),
          api.listConversations(),
          api.listProjects(),
          api.listMemories(),
          api.getSettings(),
        ]);
      setDashboard(dash);
      setDashboardError(null);
      setAgents(agentList);
      setConversations(convoList);
      setProjects(projectList);
      setMemories(memoryList);
      setSettings(currentSettings);
      setBootError(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to connect to ATLAS backend.';
      setDashboardError(msg);
      setBootError(msg);
    } finally {
      setDashboardLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshCoreData();
  }, [refreshCoreData]);

  // Global Ctrl+K / Cmd+K shortcut for Command Palette
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleNewConversation = useCallback(
    async (agentOverride?: AgentId) => {
      try {
        const created = await api.createConversation({
          agentId: agentOverride ?? settings?.agents.defaultAgentId ?? 'core',
        });
        setConversations((prev) => [created, ...prev]);
        setActiveConversationId(created.id);
        setActiveView('chat');
        void refreshCoreData();
      } catch (err) {
        setBootError(err instanceof Error ? err.message : 'Unable to create conversation.');
      }
    },
    [refreshCoreData, settings?.agents.defaultAgentId]
  );

  const handleSelectConversation = useCallback((id: string) => {
    setActiveConversationId(id);
    setActiveView('chat');
  }, []);

  const handleRenameConversation = useCallback(
    async (id: string, title: string) => {
      const updated = await api.updateConversation(id, { title });
      setConversations((prev) => prev.map((c) => (c.id === id ? updated : c)));
      void refreshCoreData();
    },
    [refreshCoreData]
  );

  const handleDeleteConversation = useCallback(
    async (id: string) => {
      await api.deleteConversation(id);
      setConversations((prev) => {
        const next = prev.filter((c) => c.id !== id);
        if (activeConversationId === id) {
          setActiveConversationId(next[0]?.id ?? null);
          if (next.length === 0 && activeView === 'chat') {
            setActiveView('dashboard');
          }
        }
        return next;
      });
      void refreshCoreData();
    },
    [activeConversationId, activeView, refreshCoreData]
  );

  const handleSelectAgentFromPalette = useCallback(
    async (agentId: AgentId) => {
      if (activeConversationId) {
        try {
          const updated = await api.updateConversation(activeConversationId, { agentId });
          setConversations((prev) =>
            prev.map((c) => (c.id === updated.id ? updated : c))
          );
          return;
        } catch {
          // Fall back to creating a new conversation with that agent
        }
      }
      await handleNewConversation(agentId);
    },
    [activeConversationId, handleNewConversation]
  );

  const activeConversation =
    conversations.find((c) => c.id === activeConversationId) ?? conversations[0] ?? null;

  const isCompact = settings?.appearance.density === 'compact';

  return (
    <div className="flex h-screen w-full overflow-hidden bg-[#090B10] text-[#E8ECF4]">
      <Sidebar
        activeView={activeView}
        onNavigate={setActiveView}
        conversations={conversations}
        activeConversationId={activeConversation?.id ?? null}
        onSelectConversation={handleSelectConversation}
        onNewConversation={() => void handleNewConversation()}
        onRenameConversation={handleRenameConversation}
        onDeleteConversation={handleDeleteConversation}
        onOpenCommandPalette={() => setPaletteOpen(true)}
        pendingApprovalsCount={dashboard?.awaitingApprovalTools ?? 0}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Context Header */}
        <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-[#1E2634] bg-[#090B10] px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="rounded-lg border border-[#1E2634] bg-[#11151D] p-1.5 text-[#858FA3] hover:text-[#E8ECF4] lg:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>

            <div className="flex min-w-0 items-center gap-2 text-sm">
              <span className="font-display font-semibold text-[#E8ECF4] whitespace-nowrap">
                {VIEW_TITLES[activeView]}
              </span>
              {activeView === 'chat' && activeConversation && (
                <>
                  <span aria-hidden="true" className="text-[#858FA3]">
                    /
                  </span>
                  <span className="truncate text-xs text-[#858FA3]">
                    {activeConversation.title}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-4 text-xs">
            {dashboard && dashboard.awaitingApprovalTools > 0 && (
              <button
                type="button"
                onClick={() => setActiveView('tools')}
                className="hidden items-center gap-1.5 text-[#F0B45C] hover:underline sm:inline-flex whitespace-nowrap"
              >
                <ShieldAlert className="h-3.5 w-3.5" />
                <span className="font-mono tabular-nums">
                  {dashboard.awaitingApprovalTools} approval pending
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setActiveView('providers')}
              className="hidden items-center gap-2 text-[#858FA3] hover:text-[#E8ECF4] md:inline-flex whitespace-nowrap"
            >
              <span>
                {dashboard?.systemHealth.geminiApi.label ??
                  (dashboard?.systemHealth.geminiApi.ok ? 'AI Ready' : 'Provider Setup Needed')}
              </span>
              <span aria-hidden="true">·</span>
              <span>Bridge: Disconnected</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveView('settings')}
              className="inline-flex items-center gap-2 rounded-lg border border-[#1E2634] bg-[#11151D] px-3 py-1.5 text-xs text-[#E8ECF4] hover:border-[#2E3A50] whitespace-nowrap"
            >
              <User className="h-3.5 w-3.5 text-[#648BFF]" />
              <span>{settings?.profile.name ?? 'Operator'}</span>
            </button>
          </div>
        </header>

        {/* Main Workspace Viewport */}
        <main
          className={`min-h-0 flex-1 overflow-y-auto ${
            isCompact ? 'p-4' : 'p-4 sm:p-6'
          }`}
        >
          {bootError && !dashboard && (
            <div className="mb-4 rounded-xl border border-[#EF6461]/40 bg-[#11151D] px-4 py-3 text-xs text-[#EF6461]">
              {bootError}
            </div>
          )}

          <div className="mx-auto max-w-7xl">
            {activeView === 'dashboard' && (
              <DashboardView
                summary={dashboard}
                loading={dashboardLoading}
                error={dashboardError}
                onRefresh={() => void refreshCoreData()}
                onNewConversation={() => void handleNewConversation()}
                onNavigate={setActiveView}
              />
            )}

            {activeView === 'chat' && settings && (
              activeConversation ? (
                <ChatView
                  conversation={activeConversation}
                  agents={agents}
                  projects={projects}
                  settings={settings}
                  onConversationUpdated={(updated) =>
                    setConversations((prev) =>
                      prev.map((c) => (c.id === updated.id ? updated : c))
                    )
                  }
                  onDataMutated={() => void refreshCoreData()}
                />
              ) : (
                <div className="flex flex-col items-center justify-center rounded-xl border border-[#1E2634] bg-[#11151D] px-6 py-16 text-center">
                  <h2 className="font-display text-lg font-semibold text-[#E8ECF4]">
                    No Active Conversation
                  </h2>
                  <p className="mt-1.5 max-w-md text-sm text-[#858FA3]">
                    Create a new conversation to chat with Gemini agents, plan tasks, or run
                    safe workspace tools.
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleNewConversation()}
                    className="mt-5 inline-flex items-center gap-2 rounded-lg bg-[#648BFF] px-4 py-2 text-xs font-semibold text-[#090B10] hover:bg-[#7A9CFF]"
                  >
                    <MessageSquarePlus className="h-4 w-4" />
                    <span>New Conversation</span>
                  </button>
                </div>
              )
            )}

            {activeView === 'tasks' && (
              <TasksView
                projects={projects}
                agents={agents}
                onDataMutated={() => void refreshCoreData()}
              />
            )}

            {activeView === 'projects' && (
              <ProjectsView
                projects={projects}
                onSelectConversation={handleSelectConversation}
                onDataMutated={() => void refreshCoreData()}
              />
            )}

            {activeView === 'memory' && (
              <MemoryView
                projects={projects}
                onDataMutated={() => void refreshCoreData()}
              />
            )}

            {activeView === 'tools' && (
              <ToolsView onDataMutated={() => void refreshCoreData()} />
            )}

            {activeView === 'providers' && (
              <ProvidersView
                onDataMutated={() => void refreshCoreData()}
                onNavigate={setActiveView}
              />
            )}

            {activeView === 'activity' && <ActivityView />}

            {activeView === 'settings' && settings && (
              <SettingsView
                settings={settings}
                agents={agents}
                onSettingsUpdated={(updated) => {
                  setSettings(updated);
                  void refreshCoreData();
                }}
                onNavigate={setActiveView}
              />
            )}
          </div>
        </main>
      </div>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onNavigate={setActiveView}
        onNewConversation={() => void handleNewConversation()}
        onSelectConversation={handleSelectConversation}
        onSelectAgent={(agentId) => void handleSelectAgentFromPalette(agentId)}
        conversations={conversations}
        projects={projects}
        memories={memories}
        agents={agents}
      />
    </div>
  );
}
