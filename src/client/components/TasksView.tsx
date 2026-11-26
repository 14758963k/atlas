import {
  Bot,
  Check,
  CheckSquare,
  History,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import type {
  AgentDefinition,
  AgentId,
  ProjectRecord,
  TaskHistoryEntry,
  TaskPriority,
  TaskRecord,
  TaskStatus,
} from '../../shared/types';
import { api } from '../api/client';
import { MarkdownRenderer } from './MarkdownRenderer';

const STATUS_OPTIONS: Array<{ value: TaskStatus; label: string }> = [
  { value: 'pending', label: 'Pending' },
  { value: 'planning', label: 'Planning' },
  { value: 'running', label: 'Running' },
  { value: 'awaiting_approval', label: 'Awaiting approval' },
  { value: 'completed', label: 'Completed' },
  { value: 'failed', label: 'Failed' },
];

const PRIORITY_COLORS: Record<TaskPriority, string> = {
  low: 'text-[#858FA3]',
  medium: 'text-[#648BFF]',
  high: 'text-[#F0B45C]',
  critical: 'text-[#EF6461]',
};

const STATUS_COLORS: Record<TaskStatus, string> = {
  pending: 'text-[#858FA3]',
  planning: 'text-[#8D7BFF]',
  running: 'text-[#648BFF]',
  awaiting_approval: 'text-[#F0B45C]',
  completed: 'text-[#35C98A]',
  failed: 'text-[#EF6461]',
};

export function TasksView({
  projects,
  agents,
  onDataMutated,
}: {
  projects: ProjectRecord[];
  agents: AgentDefinition[];
  onDataMutated: () => void;
}) {
  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [priorityFilter, setPriorityFilter] = useState<string>('all');

  const [showCreate, setShowCreate] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState<TaskPriority>('medium');
  const [projectId, setProjectId] = useState('');
  const [agentId, setAgentId] = useState<AgentId>('core');
  const [creating, setCreating] = useState(false);

  const [selectedTask, setSelectedTask] = useState<TaskRecord | null>(null);
  const [history, setHistory] = useState<TaskHistoryEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [planningTaskId, setPlanningTaskId] = useState<string | null>(null);

  const loadTasks = async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await api.listTasks({
        status: statusFilter,
        priority: priorityFilter,
      });
      setTasks(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load tasks.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadTasks();
  }, [statusFilter, priorityFilter]);

  const inspectHistory = async (task: TaskRecord) => {
    setSelectedTask(task);
    setHistoryLoading(true);
    try {
      const entries = await api.getTaskHistory(task.id);
      setHistory(entries);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load task history.');
    } finally {
      setHistoryLoading(false);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setCreating(true);
    setError(null);
    try {
      const created = await api.createTask({
        title: title.trim(),
        description: description.trim(),
        priority,
        projectId: projectId || null,
        agentId,
      });
      setTitle('');
      setDescription('');
      setPriority('medium');
      setProjectId('');
      setShowCreate(false);
      await loadTasks();
      onDataMutated();
      void inspectHistory(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create task.');
    } finally {
      setCreating(false);
    }
  };

  const handleStatusChange = async (task: TaskRecord, nextStatus: TaskStatus) => {
    setError(null);
    try {
      const updated = await api.updateTask(task.id, { status: nextStatus });
      setTasks((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      if (selectedTask?.id === updated.id) {
        void inspectHistory(updated);
      }
      onDataMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update task.');
    }
  };

  const handleDelete = async (taskId: string) => {
    setError(null);
    try {
      await api.deleteTask(taskId);
      setTasks((prev) => prev.filter((t) => t.id !== taskId));
      if (selectedTask?.id === taskId) {
        setSelectedTask(null);
      }
      onDataMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete task.');
    }
  };

  const handleGeneratePlan = async (task: TaskRecord) => {
    setPlanningTaskId(task.id);
    setError(null);
    try {
      const res = await api.planTask(task.id);
      setTasks((prev) => prev.map((t) => (t.id === res.task.id ? res.task : t)));
      void inspectHistory(res.task);
      onDataMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to plan task.');
      await loadTasks();
    } finally {
      setPlanningTaskId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[#E8ECF4]">
            Task Manager
          </h1>
          <p className="mt-1 text-sm text-[#858FA3]">
            Track priorities, transition execution states, and generate agent plans with full
            history.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowCreate((prev) => !prev)}
          className="inline-flex items-center gap-2 rounded-lg bg-[#648BFF] px-4 py-2 text-xs font-semibold text-[#090B10] hover:bg-[#7A9CFF] whitespace-nowrap"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>New Task</span>
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-[#EF6461]/40 bg-[#11151D] px-4 py-3 text-xs text-[#EF6461]">
          {error}
        </div>
      )}

      {/* Create Task Panel */}
      {showCreate && (
        <form
          onSubmit={handleCreate}
          className="space-y-4 rounded-xl border border-[#1E2634] bg-[#11151D] p-5"
        >
          <div className="flex items-center justify-between">
            <h2 className="font-display text-sm font-semibold text-[#E8ECF4]">Create Task</h2>
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="rounded p-1 text-[#858FA3] hover:text-[#E8ECF4]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="md:col-span-2">
              <label className="mb-1 block text-xs font-medium text-[#858FA3]">Title</label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Audit workspace tool path validation"
                className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-2 text-sm text-[#E8ECF4] focus:border-[#648BFF] focus:outline-none"
              />
            </div>

            <div className="md:col-span-2">
              <label className="mb-1 block text-xs font-medium text-[#858FA3]">Description</label>
              <textarea
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Acceptance criteria, constraints, or context..."
                className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-2 text-sm text-[#E8ECF4] focus:border-[#648BFF] focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[#858FA3]">Priority</label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as TaskPriority)}
                className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-2 text-sm text-[#E8ECF4]"
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="critical">Critical</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[#858FA3]">
                Assigned Agent
              </label>
              <select
                value={agentId}
                onChange={(e) => setAgentId(e.target.value as AgentId)}
                className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-2 text-sm text-[#E8ECF4]"
              >
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[#858FA3]">Project</label>
              <select
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-2 text-sm text-[#E8ECF4]"
              >
                <option value="">Unassigned</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex justify-end gap-2.5">
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="rounded-lg border border-[#1E2634] bg-[#171D27] px-4 py-2 text-xs font-medium text-[#E8ECF4]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={creating}
              className="rounded-lg bg-[#648BFF] px-4 py-2 text-xs font-semibold text-[#090B10] hover:bg-[#7A9CFF] disabled:opacity-50"
            >
              {creating ? 'Creating...' : 'Create Task'}
            </button>
          </div>
        </form>
      )}

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#1E2634] bg-[#11151D] p-3">
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={() => setStatusFilter('all')}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              statusFilter === 'all'
                ? 'bg-[#171D27] text-[#E8ECF4]'
                : 'text-[#858FA3] hover:text-[#E8ECF4]'
            }`}
          >
            All
          </button>
          {STATUS_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => setStatusFilter(opt.value)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                statusFilter === opt.value
                  ? 'bg-[#171D27] text-[#E8ECF4]'
                  : 'text-[#858FA3] hover:text-[#E8ECF4]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <select
          aria-label="Filter by priority"
          value={priorityFilter}
          onChange={(e) => setPriorityFilter(e.target.value)}
          className="rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-1.5 text-xs text-[#E8ECF4]"
        >
          <option value="all">All Priorities</option>
          <option value="critical">Critical</option>
          <option value="high">High</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
        </select>
      </div>

      {/* Main Split: Task List + Execution History Inspector */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="rounded-xl border border-[#1E2634] bg-[#11151D] lg:col-span-2">
          {loading ? (
            <div className="space-y-3 p-4">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="h-16 animate-pulse rounded-lg bg-[#171D27]" />
              ))}
            </div>
          ) : tasks.length === 0 ? (
            <div className="px-6 py-12 text-center">
              <CheckSquare className="mx-auto h-8 w-8 text-[#858FA3]" />
              <h3 className="mt-3 font-display text-sm font-semibold text-[#E8ECF4]">
                No tasks match this filter
              </h3>
              <p className="mt-1 text-xs text-[#858FA3]">
                Create a task to track multi-step work, assign an agent, or inspect execution
                history.
              </p>
              <button
                type="button"
                onClick={() => setShowCreate(true)}
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[#648BFF] px-3.5 py-2 text-xs font-semibold text-[#090B10]"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Create Task</span>
              </button>
            </div>
          ) : (
            <div className="divide-y divide-[#1E2634]">
              {tasks.map((task) => {
                const isSelected = selectedTask?.id === task.id;
                const project = projects.find((p) => p.id === task.projectId);
                const isCompleted = task.status === 'completed';

                return (
                  <div
                    key={task.id}
                    className={`flex flex-col gap-3 px-5 py-4 transition-colors sm:flex-row sm:items-center sm:justify-between ${
                      isSelected ? 'bg-[#171D27]/70' : 'hover:bg-[#171D27]/35'
                    }`}
                  >
                    <div className="flex min-w-0 items-start gap-3">
                      <button
                        type="button"
                        aria-label={isCompleted ? 'Reopen task' : 'Mark task complete'}
                        onClick={() =>
                          void handleStatusChange(
                            task,
                            isCompleted ? 'pending' : 'completed'
                          )
                        }
                        className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border transition-colors ${
                          isCompleted
                            ? 'border-[#35C98A] bg-[#35C98A] text-[#090B10]'
                            : 'border-[#3A455C] bg-[#090B10] hover:border-[#648BFF]'
                        }`}
                      >
                        {isCompleted && <Check className="h-3.5 w-3.5" />}
                      </button>

                      <div className="min-w-0">
                        <button
                          type="button"
                          onClick={() => void inspectHistory(task)}
                          className={`text-left text-sm font-medium ${
                            isCompleted ? 'text-[#858FA3] line-through' : 'text-[#E8ECF4]'
                          }`}
                        >
                          {task.title}
                        </button>
                        {task.description && (
                          <p className="mt-0.5 line-clamp-2 text-xs text-[#858FA3]">
                            {task.description}
                          </p>
                        )}
                        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-[#858FA3]">
                          <span className={`font-medium ${PRIORITY_COLORS[task.priority]}`}>
                            {task.priority} priority
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className={STATUS_COLORS[task.status]}>
                            {task.status.replaceAll('_', ' ')}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{task.agentId} agent</span>
                          {project && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-[#8D7BFF]">{project.name}</span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <select
                        aria-label={`Change status for ${task.title}`}
                        value={task.status}
                        onChange={(e) =>
                          void handleStatusChange(task, e.target.value as TaskStatus)
                        }
                        className="rounded-lg border border-[#1E2634] bg-[#090B10] px-2.5 py-1.5 text-xs text-[#E8ECF4]"
                      >
                        {STATUS_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        disabled={planningTaskId === task.id}
                        onClick={() => void handleGeneratePlan(task)}
                        title="Generate execution plan with Gemini"
                        className="inline-flex items-center gap-1 rounded-lg border border-[#1E2634] bg-[#171D27] px-2.5 py-1.5 text-xs font-medium text-[#E8ECF4] hover:border-[#648BFF] disabled:opacity-50 whitespace-nowrap"
                      >
                        <Bot className="h-3.5 w-3.5 text-[#648BFF]" />
                        <span>{planningTaskId === task.id ? 'Planning...' : 'Plan'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => void inspectHistory(task)}
                        title="Inspect execution history"
                        className="rounded-lg border border-[#1E2634] bg-[#090B10] p-1.5 text-[#858FA3] hover:text-[#E8ECF4]"
                      >
                        <History className="h-3.5 w-3.5" />
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleDelete(task.id)}
                        title="Delete task"
                        className="rounded-lg border border-[#1E2634] bg-[#090B10] p-1.5 text-[#858FA3] hover:text-[#EF6461]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Execution History Drawer */}
        <section className="rounded-xl border border-[#1E2634] bg-[#11151D]">
          <div className="border-b border-[#1E2634] px-5 py-3.5">
            <h2 className="font-display text-sm font-semibold text-[#E8ECF4]">
              Execution History
            </h2>
          </div>

          {!selectedTask ? (
            <div className="px-5 py-10 text-center text-xs text-[#858FA3]">
              Select a task or click its History icon to inspect state transitions and AI plans.
            </div>
          ) : historyLoading ? (
            <div className="space-y-3 p-4">
              <div className="h-14 animate-pulse rounded-lg bg-[#171D27]" />
              <div className="h-20 animate-pulse rounded-lg bg-[#171D27]" />
            </div>
          ) : (
            <div className="space-y-4 p-5">
              <div>
                <div className="text-sm font-semibold text-[#E8ECF4]">{selectedTask.title}</div>
                <div className="mt-1 font-mono text-xs text-[#858FA3]">
                  Created {new Date(selectedTask.createdAt).toLocaleString()}
                </div>
              </div>

              <div className="space-y-3 border-t border-[#1E2634] pt-4">
                {history.length === 0 ? (
                  <p className="text-xs text-[#858FA3]">No history events recorded.</p>
                ) : (
                  history.map((entry) => (
                    <div
                      key={entry.id}
                      className="rounded-lg border border-[#1E2634] bg-[#090B10] p-3"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-[#E8ECF4]">
                          {entry.eventType.replaceAll('_', ' ')}
                        </span>
                        <span className="font-mono text-[11px] text-[#858FA3] tabular-nums">
                          {new Date(entry.createdAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-[#858FA3]">{entry.summary}</p>
                      {entry.details && (
                        <div className="mt-2 border-t border-[#1E2634] pt-2 text-xs">
                          <MarkdownRenderer content={entry.details} showLineNumbers={false} />
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
