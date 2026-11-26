import { Pencil, Plus, Search, Sparkles, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { MemoryCategory, MemoryRecord, ProjectRecord } from '../../shared/types';
import { api } from '../api/client';

const CATEGORIES: Array<{ value: MemoryCategory; label: string }> = [
  { value: 'preference', label: 'User preferences' },
  { value: 'project', label: 'Projects' },
  { value: 'fact', label: 'Facts' },
  { value: 'instruction', label: 'Instructions' },
  { value: 'summary', label: 'Conversation summaries' },
];

export function MemoryView({
  projects,
  onDataMutated,
}: {
  projects: ProjectRecord[];
  onDataMutated: () => void;
}) {
  const [memories, setMemories] = useState<MemoryRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [categoryFilter, setCategoryFilter] = useState('all');
  const [projectFilter, setProjectFilter] = useState('all');
  const [search, setSearch] = useState('');

  const [editing, setEditing] = useState<MemoryRecord | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [formTitle, setFormTitle] = useState('');
  const [formCategory, setFormCategory] = useState<MemoryCategory>('fact');
  const [formContent, setFormContent] = useState('');
  const [formProjectId, setFormProjectId] = useState('');
  const [saving, setSaving] = useState(false);

  const loadMemories = async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await api.listMemories({
        category: categoryFilter,
        projectId: projectFilter,
        search: search.trim() || undefined,
      });
      setMemories(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load memories.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadMemories();
    }, 120);
    return () => clearTimeout(timer);
  }, [categoryFilter, projectFilter, search]);

  const openCreate = () => {
    setEditing(null);
    setFormTitle('');
    setFormCategory('fact');
    setFormContent('');
    setFormProjectId('');
    setShowForm(true);
  };

  const openEdit = (mem: MemoryRecord) => {
    setEditing(mem);
    setFormTitle(mem.title);
    setFormCategory(mem.category);
    setFormContent(mem.content);
    setFormProjectId(mem.projectId ?? '');
    setShowForm(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formTitle.trim() || !formContent.trim()) return;
    setSaving(true);
    setError(null);
    try {
      if (editing) {
        await api.updateMemory(editing.id, {
          category: formCategory,
          title: formTitle.trim(),
          content: formContent.trim(),
          projectId: formProjectId || null,
        });
      } else {
        await api.createMemory({
          category: formCategory,
          title: formTitle.trim(),
          content: formContent.trim(),
          projectId: formProjectId || null,
        });
      }
      setShowForm(false);
      await loadMemories();
      onDataMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save memory.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    setError(null);
    try {
      await api.deleteMemory(id);
      setMemories((prev) => prev.filter((m) => m.id !== id));
      onDataMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete memory.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[#E8ECF4]">
            Persistent Memory
          </h1>
          <p className="mt-1 text-sm text-[#858FA3]">
            Transparent, user-controlled memory records. Conversations are never stored here
            automatically.
          </p>
        </div>

        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center gap-2 rounded-lg bg-[#648BFF] px-4 py-2 text-xs font-semibold text-[#090B10] hover:bg-[#7A9CFF] whitespace-nowrap"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>Add Memory</span>
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-[#EF6461]/40 bg-[#11151D] px-4 py-3 text-xs text-[#EF6461]">
          {error}
        </div>
      )}

      {/* Search & Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#1E2634] bg-[#11151D] p-3">
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={() => setCategoryFilter('all')}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              categoryFilter === 'all'
                ? 'bg-[#171D27] text-[#E8ECF4]'
                : 'text-[#858FA3] hover:text-[#E8ECF4]'
            }`}
          >
            All Categories
          </button>
          {CATEGORIES.map((cat) => (
            <button
              key={cat.value}
              type="button"
              onClick={() => setCategoryFilter(cat.value)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                categoryFilter === cat.value
                  ? 'bg-[#171D27] text-[#E8ECF4]'
                  : 'text-[#858FA3] hover:text-[#E8ECF4]'
              }`}
            >
              {cat.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[#858FA3]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search memory..."
              className="rounded-lg border border-[#1E2634] bg-[#090B10] py-1.5 pl-8 pr-3 text-xs text-[#E8ECF4] placeholder-[#858FA3] focus:border-[#648BFF] focus:outline-none"
            />
          </div>

          <select
            aria-label="Filter memory by project"
            value={projectFilter}
            onChange={(e) => setProjectFilter(e.target.value)}
            className="rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-1.5 text-xs text-[#E8ECF4]"
          >
            <option value="all">All Projects</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Create/Edit Modal */}
      {showForm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          onClick={() => setShowForm(false)}
        >
          <form
            onSubmit={handleSave}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg space-y-4 rounded-xl border border-[#1E2634] bg-[#11151D] p-5 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-[#E8ECF4]">
                {editing ? 'Edit Memory' : 'Create Memory'}
              </h2>
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="rounded p-1 text-[#858FA3] hover:text-[#E8ECF4]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#858FA3]">Category</label>
                  <select
                    value={formCategory}
                    onChange={(e) => setFormCategory(e.target.value as MemoryCategory)}
                    className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-2 text-sm text-[#E8ECF4]"
                  >
                    {CATEGORIES.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-[#858FA3]">
                    Associated Project
                  </label>
                  <select
                    value={formProjectId}
                    onChange={(e) => setFormProjectId(e.target.value)}
                    className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-2 text-sm text-[#E8ECF4]"
                  >
                    <option value="">Global (All contexts)</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-[#858FA3]">Title</label>
                <input
                  type="text"
                  required
                  value={formTitle}
                  onChange={(e) => setFormTitle(e.target.value)}
                  placeholder="e.g. Preferred TypeScript architecture style"
                  className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-2 text-sm text-[#E8ECF4]"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-[#858FA3]">Content</label>
                <textarea
                  rows={5}
                  required
                  value={formContent}
                  onChange={(e) => setFormContent(e.target.value)}
                  placeholder="Exact preference, instruction, or fact to remember..."
                  className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-2 text-sm text-[#E8ECF4]"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="rounded-lg border border-[#1E2634] bg-[#171D27] px-4 py-2 text-xs font-medium text-[#E8ECF4]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-[#648BFF] px-4 py-2 text-xs font-semibold text-[#090B10] hover:bg-[#7A9CFF] disabled:opacity-50"
              >
                {saving ? 'Saving...' : editing ? 'Save Changes' : 'Create Memory'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Memory List */}
      {loading ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <div
              key={i}
              className="h-32 animate-pulse rounded-xl border border-[#1E2634] bg-[#11151D]"
            />
          ))}
        </div>
      ) : memories.length === 0 ? (
        <div className="rounded-xl border border-[#1E2634] bg-[#11151D] px-6 py-14 text-center">
          <Sparkles className="mx-auto h-8 w-8 text-[#858FA3]" />
          <h3 className="mt-3 font-display text-sm font-semibold text-[#E8ECF4]">
            No memory records found
          </h3>
          <p className="mt-1 text-xs text-[#858FA3]">
            Add preferences, persistent instructions, facts, or save summaries from chat.
          </p>
          <button
            type="button"
            onClick={openCreate}
            className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[#648BFF] px-4 py-2 text-xs font-semibold text-[#090B10]"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add First Memory</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {memories.map((mem) => {
            const proj = projects.find((p) => p.id === mem.projectId);
            const catLabel =
              CATEGORIES.find((c) => c.value === mem.category)?.label ?? mem.category;
            return (
              <article
                key={mem.id}
                className="flex flex-col justify-between rounded-xl border border-[#1E2634] bg-[#11151D] p-5"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="font-display text-sm font-semibold text-[#E8ECF4]">
                      {mem.title}
                    </h3>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openEdit(mem)}
                        aria-label={`Edit ${mem.title}`}
                        className="rounded p-1.5 text-[#858FA3] hover:bg-[#171D27] hover:text-[#E8ECF4]"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDelete(mem.id)}
                        aria-label={`Delete ${mem.title}`}
                        className="rounded p-1.5 text-[#858FA3] hover:bg-[#171D27] hover:text-[#EF6461]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#858FA3]">
                    <span className="text-[#8D7BFF]">{catLabel}</span>
                    {proj && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-[#648BFF]">{proj.name}</span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {new Date(mem.updatedAt).toLocaleDateString()}
                    </span>
                  </div>

                  <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-[#C7D0E0]">
                    {mem.content}
                  </p>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
