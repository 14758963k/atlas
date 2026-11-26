import {
  CheckSquare,
  FolderKanban,
  MessageSquare,
  Plus,
  Save,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import type {
  Conversation,
  MemoryRecord,
  ProjectRecord,
  ProjectStatus,
  TaskRecord,
} from '../../shared/types';
import { api } from '../api/client';

const PROJECT_STATUSES: Array<{ value: ProjectStatus; label: string }> = [
  { value: 'active', label: 'Active' },
  { value: 'planning', label: 'Planning' },
  { value: 'paused', label: 'Paused' },
  { value: 'completed', label: 'Completed' },
  { value: 'archived', label: 'Archived' },
];

export function ProjectsView({
  projects,
  onSelectConversation,
  onDataMutated,
}: {
  projects: ProjectRecord[];
  onSelectConversation: (id: string) => void;
  onDataMutated: () => void;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(projects[0]?.id ?? null);
  const [detail, setDetail] = useState<{
    project: ProjectRecord;
    tasks: TaskRecord[];
    memories: MemoryRecord[];
    conversations: Conversation[];
  } | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [status, setStatus] = useState<ProjectStatus>('active');
  const [creating, setCreating] = useState(false);

  const [notesDraft, setNotesDraft] = useState('');
  const [statusDraft, setStatusDraft] = useState<ProjectStatus>('active');
  const [savingDetail, setSavingDetail] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  const loadDetail = async (id: string) => {
    setLoadingDetail(true);
    setError(null);
    try {
      const res = await api.getProjectDetail(id);
      setDetail(res);
      setNotesDraft(res.project.notes);
      setStatusDraft(res.project.status);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load project detail.');
    } finally {
      setLoadingDetail(false);
    }
  };

  useEffect(() => {
    if (selectedId) {
      void loadDetail(selectedId);
    } else {
      setDetail(null);
    }
  }, [selectedId]);

  useEffect(() => {
    if (!selectedId && projects.length > 0) {
      setSelectedId(projects[0].id);
    }
  }, [projects, selectedId]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setCreating(true);
    setError(null);
    try {
      const created = await api.createProject({
        name: name.trim(),
        description: description.trim(),
        status,
      });
      setName('');
      setDescription('');
      setStatus('active');
      setShowCreate(false);
      onDataMutated();
      setSelectedId(created.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create project.');
    } finally {
      setCreating(false);
    }
  };

  const handleSaveNotesAndStatus = async () => {
    if (!detail) return;
    setSavingDetail(true);
    setError(null);
    try {
      const updated = await api.updateProject(detail.project.id, {
        status: statusDraft,
        notes: notesDraft,
      });
      setDetail((prev) => (prev ? { ...prev, project: updated } : null));
      onDataMutated();
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 1800);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save project.');
    } finally {
      setSavingDetail(false);
    }
  };

  const handleDelete = async (id: string) => {
    setError(null);
    try {
      await api.deleteProject(id);
      onDataMutated();
      if (selectedId === id) {
        const remaining = projects.filter((p) => p.id !== id);
        setSelectedId(remaining[0]?.id ?? null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete project.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[#E8ECF4]">
            Projects
          </h1>
          <p className="mt-1 text-sm text-[#858FA3]">
            Group related tasks, conversations, persistent memories, and working notes.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowCreate((prev) => !prev)}
          className="inline-flex items-center gap-2 rounded-lg bg-[#648BFF] px-4 py-2 text-xs font-semibold text-[#090B10] hover:bg-[#7A9CFF] whitespace-nowrap"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>New Project</span>
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-[#EF6461]/40 bg-[#11151D] px-4 py-3 text-xs text-[#EF6461]">
          {error}
        </div>
      )}

      {showCreate && (
        <form
          onSubmit={handleCreate}
          className="space-y-4 rounded-xl border border-[#1E2634] bg-[#11151D] p-5"
        >
          <div className="flex items-center justify-between">
            <h2 className="font-display text-sm font-semibold text-[#E8ECF4]">Create Project</h2>
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="rounded p-1 text-[#858FA3] hover:text-[#E8ECF4]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-[#858FA3]">Project Name</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Windows Companion Protocol"
                className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-2 text-sm text-[#E8ECF4] focus:border-[#648BFF] focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[#858FA3]">Status</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as ProjectStatus)}
                className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-2 text-sm text-[#E8ECF4]"
              >
                {PROJECT_STATUSES.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-2">
              <label className="mb-1 block text-xs font-medium text-[#858FA3]">Description</label>
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Scope, goals, and key deliverables..."
                className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-2 text-sm text-[#E8ECF4]"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2">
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
              {creating ? 'Creating...' : 'Create Project'}
            </button>
          </div>
        </form>
      )}

      {projects.length === 0 ? (
        <div className="rounded-xl border border-[#1E2634] bg-[#11151D] px-6 py-14 text-center">
          <FolderKanban className="mx-auto h-8 w-8 text-[#858FA3]" />
          <h3 className="mt-3 font-display text-sm font-semibold text-[#E8ECF4]">
            No projects yet
          </h3>
          <p className="mt-1 text-xs text-[#858FA3]">
            Create a project to organize tasks, notes, memory entries, and linked conversations.
          </p>
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[#648BFF] px-4 py-2 text-xs font-semibold text-[#090B10]"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Create First Project</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          {/* Project Directory */}
          <div className="space-y-2 rounded-xl border border-[#1E2634] bg-[#11151D] p-3">
            {projects.map((proj) => {
              const isSelected = selectedId === proj.id;
              return (
                <div
                  key={proj.id}
                  className={`flex items-center justify-between gap-2 rounded-lg border px-3.5 py-3 transition-colors ${
                    isSelected
                      ? 'border-[#648BFF]/50 bg-[#171D27]'
                      : 'border-transparent hover:bg-[#171D27]/60'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedId(proj.id)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="truncate text-sm font-medium text-[#E8ECF4]">{proj.name}</div>
                    <div className="mt-0.5 flex items-center gap-2 text-xs text-[#858FA3]">
                      <span>{proj.status}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {proj.taskCount ?? 0} tasks
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {proj.memoryCount ?? 0} memories
                      </span>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDelete(proj.id)}
                    aria-label={`Delete ${proj.name}`}
                    className="rounded p-1.5 text-[#858FA3] hover:bg-[#090B10] hover:text-[#EF6461]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
          </div>

          {/* Selected Project Detail */}
          <div className="rounded-xl border border-[#1E2634] bg-[#11151D] p-5 lg:col-span-2">
            {loadingDetail ? (
              <div className="space-y-4">
                <div className="h-8 w-1/3 animate-pulse rounded bg-[#171D27]" />
                <div className="h-40 animate-pulse rounded bg-[#171D27]" />
              </div>
            ) : detail ? (
              <div className="space-y-6">
                <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#1E2634] pb-4">
                  <div>
                    <h2 className="font-display text-lg font-semibold text-[#E8ECF4]">
                      {detail.project.name}
                    </h2>
                    {detail.project.description && (
                      <p className="mt-1 text-sm text-[#858FA3]">{detail.project.description}</p>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <select
                      aria-label="Project status"
                      value={statusDraft}
                      onChange={(e) => setStatusDraft(e.target.value as ProjectStatus)}
                      className="rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-1.5 text-xs text-[#E8ECF4]"
                    >
                      {PROJECT_STATUSES.map((s) => (
                        <option key={s.value} value={s.value}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={savingDetail}
                      onClick={() => void handleSaveNotesAndStatus()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#648BFF] px-3.5 py-1.5 text-xs font-semibold text-[#090B10] hover:bg-[#7A9CFF] disabled:opacity-50"
                    >
                      <Save className="h-3.5 w-3.5" />
                      <span>
                        {savingDetail ? 'Saving...' : savedNotice ? 'Saved' : 'Save Changes'}
                      </span>
                    </button>
                  </div>
                </div>

                {/* Project Notes */}
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-[#858FA3]">
                    Project Notes (included in linked agent conversations)
                  </label>
                  <textarea
                    rows={5}
                    value={notesDraft}
                    onChange={(e) => setNotesDraft(e.target.value)}
                    placeholder="Record architecture decisions, constraints, and working notes..."
                    className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] p-3 font-mono text-xs leading-relaxed text-[#E8ECF4] focus:border-[#648BFF] focus:outline-none"
                  />
                </div>

                {/* Associated Entities */}
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div className="rounded-lg border border-[#1E2634] bg-[#090B10] p-4">
                    <div className="mb-2.5 flex items-center gap-2 text-xs font-semibold text-[#E8ECF4]">
                      <CheckSquare className="h-3.5 w-3.5 text-[#648BFF]" />
                      <span>Associated Tasks ({detail.tasks.length})</span>
                    </div>
                    {detail.tasks.length === 0 ? (
                      <p className="text-xs text-[#858FA3]">No tasks linked to this project.</p>
                    ) : (
                      <ul className="space-y-2">
                        {detail.tasks.map((t) => (
                          <li
                            key={t.id}
                            className="flex items-center justify-between gap-2 text-xs"
                          >
                            <span className="truncate text-[#E8ECF4]">{t.title}</span>
                            <span className="shrink-0 font-mono text-[#858FA3]">{t.status}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  <div className="rounded-lg border border-[#1E2634] bg-[#090B10] p-4">
                    <div className="mb-2.5 flex items-center gap-2 text-xs font-semibold text-[#E8ECF4]">
                      <Sparkles className="h-3.5 w-3.5 text-[#8D7BFF]" />
                      <span>Project Memories ({detail.memories.length})</span>
                    </div>
                    {detail.memories.length === 0 ? (
                      <p className="text-xs text-[#858FA3]">
                        No memories linked to this project.
                      </p>
                    ) : (
                      <ul className="space-y-2">
                        {detail.memories.map((m) => (
                          <li key={m.id} className="text-xs">
                            <div className="truncate font-medium text-[#E8ECF4]">{m.title}</div>
                            <div className="truncate text-[#858FA3]">{m.content}</div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>

                {/* Associated Conversations */}
                <div className="rounded-lg border border-[#1E2634] bg-[#090B10] p-4">
                  <div className="mb-2.5 flex items-center gap-2 text-xs font-semibold text-[#E8ECF4]">
                    <MessageSquare className="h-3.5 w-3.5 text-[#35C98A]" />
                    <span>Linked Conversations ({detail.conversations.length})</span>
                  </div>
                  {detail.conversations.length === 0 ? (
                    <p className="text-xs text-[#858FA3]">
                      Link a conversation to this project from the Chat workspace header.
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {detail.conversations.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => onSelectConversation(c.id)}
                          className="rounded-lg border border-[#1E2634] bg-[#11151D] px-3 py-1.5 text-xs text-[#E8ECF4] hover:border-[#648BFF]"
                        >
                          {c.title}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
