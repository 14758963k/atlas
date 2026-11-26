import {
  Activity,
  Check,
  CheckSquare,
  Command,
  Cpu,
  FolderKanban,
  LayoutDashboard,
  MessageSquare,
  MessageSquarePlus,
  Pencil,
  Settings,
  Sparkles,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { useState } from 'react';
import type { AppView, Conversation } from '../../shared/types';

const NAV_ITEMS: Array<{ id: AppView; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'tasks', label: 'Tasks', icon: CheckSquare },
  { id: 'projects', label: 'Projects', icon: FolderKanban },
  { id: 'memory', label: 'Memory', icon: Sparkles },
  { id: 'tools', label: 'Tools', icon: Wrench },
  { id: 'providers', label: 'Providers', icon: Cpu },
  { id: 'activity', label: 'Activity', icon: Activity },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export function Sidebar({
  activeView,
  onNavigate,
  conversations,
  activeConversationId,
  onSelectConversation,
  onNewConversation,
  onRenameConversation,
  onDeleteConversation,
  onOpenCommandPalette,
  pendingApprovalsCount,
  mobileOpen,
  onCloseMobile,
}: {
  activeView: AppView;
  onNavigate: (view: AppView) => void;
  conversations: Conversation[];
  activeConversationId: string | null;
  onSelectConversation: (id: string) => void;
  onNewConversation: () => void;
  onRenameConversation: (id: string, title: string) => Promise<void>;
  onDeleteConversation: (id: string) => Promise<void>;
  onOpenCommandPalette: () => void;
  pendingApprovalsCount: number;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');

  const startEditing = (convo: Conversation) => {
    setEditingId(convo.id);
    setEditTitle(convo.title);
  };

  const commitEdit = async (id: string) => {
    const trimmed = editTitle.trim();
    setEditingId(null);
    if (trimmed) {
      await onRenameConversation(id, trimmed);
    }
  };

  const content = (
    <aside className="flex h-full w-[264px] shrink-0 flex-col border-r border-[#1E2634] bg-[#11151D]">
      {/* ATLAS Identity */}
      <div className="flex h-14 items-center justify-between border-b border-[#1E2634] px-4">
        <button
          type="button"
          onClick={() => {
            onNavigate('dashboard');
            onCloseMobile();
          }}
          className="flex items-center gap-2.5 text-left focus-visible:outline-2 focus-visible:outline-[#648BFF] rounded"
        >
          <svg
            width="24"
            height="24"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
            className="shrink-0"
          >
            <rect
              x="2"
              y="2"
              width="20"
              height="20"
              rx="5"
              fill="#171D27"
              stroke="#648BFF"
              strokeWidth="1.5"
            />
            <path
              d="M12 6.5L17 17H14.6L13.5 14.5H10.5L9.4 17H7L12 6.5ZM11.2 12.6H12.8L12 10.6L11.2 12.6Z"
              fill="#E8ECF4"
            />
          </svg>
          <span className="font-display text-base font-bold tracking-tight text-[#E8ECF4] whitespace-nowrap">
            ATLAS
          </span>
        </button>

        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close sidebar"
          className="rounded p-1 text-[#858FA3] hover:bg-[#171D27] hover:text-[#E8ECF4] lg:hidden"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Primary Action: New Conversation */}
      <div className="p-3 pb-2">
        <button
          type="button"
          onClick={() => {
            onNewConversation();
            onCloseMobile();
          }}
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#648BFF] px-4 py-2.5 text-sm font-semibold text-[#090B10] transition-colors hover:bg-[#7A9CFF] focus-visible:outline-2 focus-visible:outline-[#E8ECF4] whitespace-nowrap"
        >
          <MessageSquarePlus className="h-4 w-4 shrink-0" />
          <span>New Conversation</span>
        </button>
      </div>

      {/* Primary Workspace Navigation */}
      <nav aria-label="Workspace sections" className="space-y-0.5 px-3 py-1">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onNavigate(item.id);
                onCloseMobile();
              }}
              className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm font-medium transition-colors whitespace-nowrap ${
                isActive
                  ? 'bg-[#171D27] text-[#E8ECF4]'
                  : 'text-[#858FA3] hover:bg-[#171D27]/60 hover:text-[#E8ECF4]'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Icon
                  className={`h-4 w-4 shrink-0 ${
                    isActive ? 'text-[#648BFF]' : 'text-[#858FA3]'
                  }`}
                />
                <span>{item.label}</span>
              </span>
              {item.id === 'tools' && pendingApprovalsCount > 0 && (
                <span className="font-mono text-xs text-[#F0B45C] tabular-nums">
                  {pendingApprovalsCount} pending
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Chat History */}
      <div className="mt-3 flex min-h-0 flex-1 flex-col border-t border-[#1E2634] px-3 pt-3">
        <div className="mb-2 flex items-center justify-between px-2">
          <span className="text-xs font-medium text-[#858FA3]">Chat History</span>
          <span className="font-mono text-xs text-[#858FA3] tabular-nums">
            {conversations.length}
          </span>
        </div>

        <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto pr-1 pb-2">
          {conversations.length === 0 ? (
            <div className="px-2 py-4 text-xs text-[#858FA3]">
              No conversations yet. Start one above.
            </div>
          ) : (
            conversations.map((convo) => {
              const isSelected =
                activeView === 'chat' && activeConversationId === convo.id;
              const isEditing = editingId === convo.id;

              return (
                <div
                  key={convo.id}
                  className={`group flex items-center gap-1.5 rounded-lg px-2.5 py-2 transition-colors ${
                    isSelected
                      ? 'bg-[#171D27] text-[#E8ECF4]'
                      : 'text-[#9BA5B8] hover:bg-[#171D27]/60 hover:text-[#E8ECF4]'
                  }`}
                >
                  <MessageSquare
                    className={`h-3.5 w-3.5 shrink-0 ${
                      isSelected ? 'text-[#648BFF]' : 'text-[#858FA3]'
                    }`}
                  />

                  {isEditing ? (
                    <div className="flex min-w-0 flex-1 items-center gap-1">
                      <input
                        type="text"
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void commitEdit(convo.id);
                          if (e.key === 'Escape') setEditingId(null);
                        }}
                        autoFocus
                        className="w-full rounded border border-[#648BFF] bg-[#090B10] px-1.5 py-0.5 text-xs text-[#E8ECF4] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => void commitEdit(convo.id)}
                        aria-label="Save title"
                        className="rounded p-0.5 text-[#35C98A] hover:bg-[#090B10]"
                      >
                        <Check className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          onSelectConversation(convo.id);
                          onCloseMobile();
                        }}
                        className="min-w-0 flex-1 truncate text-left text-xs font-medium"
                        title={convo.title}
                      >
                        {convo.title}
                      </button>

                      <div className="hidden shrink-0 items-center gap-0.5 group-hover:flex">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            startEditing(convo);
                          }}
                          aria-label={`Rename ${convo.title}`}
                          className="rounded p-1 text-[#858FA3] hover:bg-[#090B10] hover:text-[#E8ECF4]"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void onDeleteConversation(convo.id);
                          }}
                          aria-label={`Delete ${convo.title}`}
                          className="rounded p-1 text-[#858FA3] hover:bg-[#090B10] hover:text-[#EF6461]"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Command Palette Trigger */}
      <div className="border-t border-[#1E2634] p-3">
        <button
          type="button"
          onClick={onOpenCommandPalette}
          className="flex w-full items-center justify-between rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-2 text-xs text-[#858FA3] transition-colors hover:border-[#2C374C] hover:text-[#E8ECF4]"
        >
          <span className="flex items-center gap-2">
            <Command className="h-3.5 w-3.5" />
            <span>Command Palette</span>
          </span>
          <kbd className="font-mono text-[11px] text-[#858FA3]">Ctrl+K</kbd>
        </button>
      </div>
    </aside>
  );

  return (
    <>
      <div className="hidden h-full lg:block">{content}</div>
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 flex bg-black/60 lg:hidden"
          onClick={onCloseMobile}
        >
          <div className="h-full" onClick={(e) => e.stopPropagation()}>
            {content}
          </div>
        </div>
      )}
    </>
  );
}
