import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FolderKanban,
  MessageSquarePlus,
  Plus,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import type { AppView, DashboardSummary } from '../../shared/types';

function formatRelativeTime(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const min = Math.floor(diffMs / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min}m ago`;
  const hrs = Math.floor(min / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return new Date(iso).toLocaleDateString();
}

export function DashboardView({
  summary,
  loading,
  error,
  onRefresh,
  onNewConversation,
  onNavigate,
}: {
  summary: DashboardSummary | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onNewConversation: () => void;
  onNavigate: (view: AppView) => void;
}) {
  if (loading && !summary) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
          {Array.from({ length: 5 }).map((_, i) => (
            <div
              key={i}
              className="h-24 animate-pulse rounded-xl border border-[#1E2634] bg-[#11151D]"
            />
          ))}
        </div>
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <div className="h-72 animate-pulse rounded-xl border border-[#1E2634] bg-[#11151D] lg:col-span-2" />
          <div className="h-72 animate-pulse rounded-xl border border-[#1E2634] bg-[#11151D]" />
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-xl border border-[#EF6461]/40 bg-[#11151D] p-6">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <h2 className="font-display text-base font-semibold text-[#E8ECF4]">
              Unable to load dashboard telemetry
            </h2>
            <p className="text-sm text-[#858FA3]">{error}</p>
          </div>
          <button
            type="button"
            onClick={onRefresh}
            className="inline-flex items-center gap-2 rounded-lg border border-[#1E2634] bg-[#171D27] px-3.5 py-2 text-xs font-medium text-[#E8ECF4] hover:border-[#648BFF]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Retry</span>
          </button>
        </div>
      </div>
    );
  }

  if (!summary) return null;

  const isFreshWorkspace =
    summary.totalConversations === 0 &&
    summary.completedTasks === 0 &&
    summary.pendingTasks === 0 &&
    summary.totalProjects === 0;

  return (
    <div className="space-y-6">
      {/* Header action strip */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[#E8ECF4]">
            Workspace Overview
          </h1>
          <p className="mt-1 text-sm text-[#858FA3]">
            Live state from local SQLite storage, tool execution logs, and multi-provider AI
            orchestration.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onRefresh}
            className="inline-flex items-center gap-2 rounded-lg border border-[#1E2634] bg-[#11151D] px-3.5 py-2 text-xs font-medium text-[#E8ECF4] transition-colors hover:bg-[#171D27] whitespace-nowrap"
          >
            <RefreshCw className="h-3.5 w-3.5 text-[#858FA3]" />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={onNewConversation}
            className="inline-flex items-center gap-2 rounded-lg bg-[#648BFF] px-4 py-2 text-xs font-semibold text-[#090B10] transition-colors hover:bg-[#7A9CFF] whitespace-nowrap"
          >
            <MessageSquarePlus className="h-3.5 w-3.5" />
            <span>Start Chat</span>
          </button>
        </div>
      </div>

      {/* Pending Approvals Callout when real tools are awaiting confirmation */}
      {summary.awaitingApprovalTools > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#F0B45C]/40 bg-[#171D27] px-5 py-3.5">
          <div className="flex items-center gap-3">
            <ShieldAlert className="h-5 w-5 shrink-0 text-[#F0B45C]" />
            <div>
              <p className="text-sm font-medium text-[#E8ECF4]">
                {summary.awaitingApprovalTools} workspace write{' '}
                {summary.awaitingApprovalTools === 1 ? 'operation requires' : 'operations require'}{' '}
                your approval
              </p>
              <p className="text-xs text-[#858FA3]">
                Review proposed tool inputs before anything is written to disk.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('tools')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#F0B45C] px-3.5 py-2 text-xs font-semibold text-[#090B10] hover:bg-[#F5C376] whitespace-nowrap"
          >
            <span>Inspect Approvals</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <div className="rounded-xl border border-[#1E2634] bg-[#11151D] p-4">
          <div className="text-xs font-medium text-[#858FA3]">Agent Status</div>
          <div className="mt-2 flex items-center gap-2">
            {summary.agentStatus === 'ready' ? (
              <>
                <CheckCircle2 className="h-4 w-4 text-[#35C98A]" />
                <span className="font-display text-lg font-semibold text-[#E8ECF4]">Ready</span>
              </>
            ) : (
              <>
                <AlertTriangle className="h-4 w-4 text-[#F0B45C]" />
                <span className="font-display text-lg font-semibold text-[#F0B45C]">
                  Key Required
                </span>
              </>
            )}
          </div>
          <div className="mt-1 truncate font-mono text-xs text-[#858FA3]">
            {summary.activeModel}
          </div>
        </div>

        <div className="rounded-xl border border-[#1E2634] bg-[#11151D] p-4">
          <div className="text-xs font-medium text-[#858FA3]">Total Conversations</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-[#E8ECF4] tabular-nums">
            {summary.totalConversations}
          </div>
          <div className="mt-1 font-mono text-xs text-[#858FA3] tabular-nums">
            {summary.totalMessages} persisted messages
          </div>
        </div>

        <div className="rounded-xl border border-[#1E2634] bg-[#11151D] p-4">
          <div className="text-xs font-medium text-[#858FA3]">Completed Tasks</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-[#35C98A] tabular-nums">
            {summary.completedTasks}
          </div>
          <div className="mt-1 text-xs text-[#858FA3]">Verified in task ledger</div>
        </div>

        <div className="rounded-xl border border-[#1E2634] bg-[#11151D] p-4">
          <div className="text-xs font-medium text-[#858FA3]">Pending Tasks</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-[#E8ECF4] tabular-nums">
            {summary.pendingTasks}
          </div>
          <div className="mt-1 text-xs text-[#858FA3]">Queued or in progress</div>
        </div>

        <div className="rounded-xl border border-[#1E2634] bg-[#11151D] p-4">
          <div className="text-xs font-medium text-[#858FA3]">Available Tools</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-[#648BFF] tabular-nums">
            {summary.enabledTools} / {summary.availableTools}
          </div>
          <div className="mt-1 font-mono text-xs text-[#858FA3] tabular-nums">
            {summary.totalMemories} saved memories
          </div>
        </div>
      </div>

      {/* Onboarding empty state on brand-new install */}
      {isFreshWorkspace && (
        <div className="rounded-xl border border-[#1E2634] bg-[#11151D] p-6">
          <h2 className="font-display text-base font-semibold text-[#E8ECF4]">
            Fresh ATLAS Installation
          </h2>
          <p className="mt-1.5 max-w-2xl text-sm text-[#858FA3]">
            Your SQLite database and confined workspace directory are initialized. Begin by
            starting a conversation with an agent, creating a project, or registering your first
            task.
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={onNewConversation}
              className="inline-flex items-center gap-2 rounded-lg bg-[#648BFF] px-4 py-2 text-xs font-semibold text-[#090B10] hover:bg-[#7A9CFF]"
            >
              <MessageSquarePlus className="h-3.5 w-3.5" />
              <span>Start First Conversation</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('projects')}
              className="inline-flex items-center gap-2 rounded-lg border border-[#1E2634] bg-[#171D27] px-4 py-2 text-xs font-medium text-[#E8ECF4] hover:border-[#648BFF]"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Create Project</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('tasks')}
              className="inline-flex items-center gap-2 rounded-lg border border-[#1E2634] bg-[#171D27] px-4 py-2 text-xs font-medium text-[#E8ECF4] hover:border-[#648BFF]"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Task</span>
            </button>
          </div>
        </div>
      )}

      {/* Main Content Split: Recent Activity + Projects & System Health */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Recent Activity */}
        <section className="rounded-xl border border-[#1E2634] bg-[#11151D] lg:col-span-2">
          <div className="flex items-center justify-between border-b border-[#1E2634] px-5 py-3.5">
            <h2 className="font-display text-sm font-semibold text-[#E8ECF4]">Recent Activity</h2>
            <button
              type="button"
              onClick={() => onNavigate('activity')}
              className="text-xs font-medium text-[#648BFF] hover:text-[#8CA8FF]"
            >
              View full log
            </button>
          </div>

          {summary.recentActivity.length === 0 ? (
            <div className="px-5 py-10 text-center text-sm text-[#858FA3]">
              No activity recorded yet. Actions across chat, tasks, tools, and memory appear here
              chronologically.
            </div>
          ) : (
            <div className="divide-y divide-[#1E2634]">
              {summary.recentActivity.map((entry) => (
                <div
                  key={entry.id}
                  className="flex items-start justify-between gap-4 px-5 py-3.5"
                >
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium text-[#E8ECF4]">
                      {entry.title}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-[#858FA3]">
                      <span
                        className={
                          entry.severity === 'error'
                            ? 'text-[#EF6461]'
                            : entry.severity === 'warning'
                              ? 'text-[#F0B45C]'
                              : entry.severity === 'success'
                                ? 'text-[#35C98A]'
                                : 'text-[#648BFF]'
                        }
                      >
                        {entry.eventType.replaceAll('_', ' ')}
                      </span>
                      {entry.details && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="truncate max-w-md">{entry.details}</span>
                        </>
                      )}
                    </div>
                  </div>
                  <span className="shrink-0 font-mono text-xs text-[#858FA3] tabular-nums">
                    {formatRelativeTime(entry.createdAt)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Right Column: Recent Projects + System Health */}
        <div className="space-y-6">
          {/* System Health */}
          <section className="rounded-xl border border-[#1E2634] bg-[#11151D]">
            <div className="border-b border-[#1E2634] px-5 py-3.5">
              <h2 className="font-display text-sm font-semibold text-[#E8ECF4]">System Health</h2>
            </div>
            <div className="divide-y divide-[#1E2634]">
              <div className="flex items-center justify-between px-5 py-3">
                <span className="text-xs text-[#858FA3]">Persistence Layer</span>
                <span
                  className={`font-mono text-xs ${
                    summary.systemHealth.database.ok ? 'text-[#35C98A]' : 'text-[#EF6461]'
                  }`}
                >
                  {summary.systemHealth.database.label}
                </span>
              </div>
              <div className="flex items-center justify-between px-5 py-3">
                <span className="text-xs text-[#858FA3]">AI Provider Runtime</span>
                <button
                  type="button"
                  onClick={() => onNavigate('providers')}
                  className={`font-mono text-xs underline decoration-dotted hover:opacity-80 ${
                    summary.systemHealth.geminiApi.ok ? 'text-[#35C98A]' : 'text-[#F0B45C]'
                  }`}
                >
                  {summary.systemHealth.geminiApi.label}
                </button>
              </div>
              <div className="flex items-center justify-between px-5 py-3">
                <span className="text-xs text-[#858FA3]">Workspace Sandbox</span>
                <span className="font-mono text-xs text-[#E8ECF4]">
                  {summary.systemHealth.workspace.label}
                </span>
              </div>
              <div className="flex items-center justify-between px-5 py-3">
                <span className="text-xs text-[#858FA3]">Windows Local Bridge</span>
                <button
                  type="button"
                  onClick={() => onNavigate('settings')}
                  className="font-mono text-xs text-[#858FA3] underline decoration-dotted hover:text-[#E8ECF4]"
                >
                  {summary.systemHealth.localBridge.label}
                </button>
              </div>
            </div>
          </section>

          {/* Recent Projects */}
          <section className="rounded-xl border border-[#1E2634] bg-[#11151D]">
            <div className="flex items-center justify-between border-b border-[#1E2634] px-5 py-3.5">
              <h2 className="font-display text-sm font-semibold text-[#E8ECF4]">
                Recent Projects
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('projects')}
                className="text-xs font-medium text-[#648BFF] hover:text-[#8CA8FF]"
              >
                Manage
              </button>
            </div>
            {summary.recentProjects.length === 0 ? (
              <div className="px-5 py-8 text-center">
                <FolderKanban className="mx-auto h-6 w-6 text-[#858FA3]" />
                <p className="mt-2 text-xs text-[#858FA3]">No projects created yet.</p>
                <button
                  type="button"
                  onClick={() => onNavigate('projects')}
                  className="mt-3 text-xs font-medium text-[#648BFF] hover:underline"
                >
                  Create your first project
                </button>
              </div>
            ) : (
              <div className="divide-y divide-[#1E2634]">
                {summary.recentProjects.map((project) => (
                  <button
                    key={project.id}
                    type="button"
                    onClick={() => onNavigate('projects')}
                    className="flex w-full items-center justify-between px-5 py-3 text-left transition-colors hover:bg-[#171D27]/60"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium text-[#E8ECF4]">
                        {project.name}
                      </div>
                      <div className="mt-0.5 flex items-center gap-2 text-xs text-[#858FA3]">
                        <span>{project.status}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {project.completedTaskCount ?? 0}/{project.taskCount ?? 0} tasks
                        </span>
                      </div>
                    </div>
                    <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[#858FA3]" />
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
