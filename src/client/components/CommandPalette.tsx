import {
  Activity,
  Bot,
  CheckSquare,
  Cpu,
  FolderKanban,
  LayoutDashboard,
  MessageSquarePlus,
  Search,
  Settings,
  Sparkles,
  Wrench,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  AgentDefinition,
  AgentId,
  AppView,
  Conversation,
  MemoryRecord,
  ProjectRecord,
} from '../../shared/types';

interface CommandItem {
  id: string;
  group: string;
  label: string;
  hint?: string;
  icon: typeof LayoutDashboard;
  action: () => void;
}

export function CommandPalette({
  open,
  onClose,
  onNavigate,
  onNewConversation,
  onSelectConversation,
  onSelectAgent,
  conversations,
  projects,
  memories,
  agents,
}: {
  open: boolean;
  onClose: () => void;
  onNavigate: (view: AppView) => void;
  onNewConversation: () => void;
  onSelectConversation: (id: string) => void;
  onSelectAgent: (agentId: AgentId) => void;
  conversations: Conversation[];
  projects: ProjectRecord[];
  memories: MemoryRecord[];
  agents: AgentDefinition[];
}) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  const items = useMemo<CommandItem[]>(() => {
    const base: CommandItem[] = [
      {
        id: 'action-new-chat',
        group: 'Actions',
        label: 'New Conversation',
        hint: 'Start a fresh Gemini thread',
        icon: MessageSquarePlus,
        action: () => {
          onNewConversation();
          onClose();
        },
      },
      {
        id: 'nav-dashboard',
        group: 'Navigation',
        label: 'Go to Dashboard',
        hint: 'Workspace overview & health',
        icon: LayoutDashboard,
        action: () => {
          onNavigate('dashboard');
          onClose();
        },
      },
      {
        id: 'nav-tasks',
        group: 'Navigation',
        label: 'Go to Tasks',
        hint: 'Manage priorities & execution history',
        icon: CheckSquare,
        action: () => {
          onNavigate('tasks');
          onClose();
        },
      },
      {
        id: 'nav-projects',
        group: 'Navigation',
        label: 'Go to Projects',
        hint: 'Organize tasks, notes & memory',
        icon: FolderKanban,
        action: () => {
          onNavigate('projects');
          onClose();
        },
      },
      {
        id: 'nav-memory',
        group: 'Navigation',
        label: 'Go to Memory',
        hint: 'Persistent preferences, facts & instructions',
        icon: Sparkles,
        action: () => {
          onNavigate('memory');
          onClose();
        },
      },
      {
        id: 'nav-tools',
        group: 'Navigation',
        label: 'Go to Tools & Inspector',
        hint: 'Run tools, review approvals & workspace files',
        icon: Wrench,
        action: () => {
          onNavigate('tools');
          onClose();
        },
      },
      {
        id: 'nav-providers',
        group: 'Navigation',
        label: 'Go to Providers & Key Vault',
        hint: 'Manage AI providers, API keys, models, OmegaTech & routing',
        icon: Cpu,
        action: () => {
          onNavigate('providers');
          onClose();
        },
      },
      {
        id: 'nav-activity',
        group: 'Navigation',
        label: 'Go to Activity Log',
        hint: 'Chronological audit trail',
        icon: Activity,
        action: () => {
          onNavigate('activity');
          onClose();
        },
      },
      {
        id: 'nav-settings',
        group: 'Navigation',
        label: 'Go to Settings',
        hint: 'AI model, tools, local agent bridge',
        icon: Settings,
        action: () => {
          onNavigate('settings');
          onClose();
        },
      },
    ];

    for (const agent of agents) {
      base.push({
        id: `agent-${agent.id}`,
        group: 'Switch Agent',
        label: `Switch to ${agent.name}`,
        hint: agent.role,
        icon: Bot,
        action: () => {
          onSelectAgent(agent.id);
          onNavigate('chat');
          onClose();
        },
      });
    }

    for (const convo of conversations.slice(0, 8)) {
      base.push({
        id: `convo-${convo.id}`,
        group: 'Conversations',
        label: convo.title,
        hint: `${convo.agentId} agent`,
        icon: MessageSquarePlus,
        action: () => {
          onSelectConversation(convo.id);
          onClose();
        },
      });
    }

    for (const proj of projects.slice(0, 6)) {
      base.push({
        id: `proj-${proj.id}`,
        group: 'Projects',
        label: proj.name,
        hint: proj.status,
        icon: FolderKanban,
        action: () => {
          onNavigate('projects');
          onClose();
        },
      });
    }

    for (const mem of memories.slice(0, 6)) {
      base.push({
        id: `mem-${mem.id}`,
        group: 'Memory',
        label: mem.title,
        hint: mem.category,
        icon: Sparkles,
        action: () => {
          onNavigate('memory');
          onClose();
        },
      });
    }

    return base;
  }, [
    agents,
    conversations,
    memories,
    onClose,
    onNavigate,
    onNewConversation,
    onSelectAgent,
    onSelectConversation,
    projects,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items.slice(0, 14);
    return items.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        (item.hint?.toLowerCase().includes(q) ?? false) ||
        item.group.toLowerCase().includes(q)
    );
  }, [items, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  if (!open) return null;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (filtered.length === 0 ? 0 : (prev + 1) % filtered.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) =>
        filtered.length === 0 ? 0 : (prev - 1 + filtered.length) % filtered.length
      );
    } else if (e.key === 'Enter' && filtered[activeIndex]) {
      e.preventDefault();
      filtered[activeIndex].action();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/70 px-4 pt-[12vh] backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        className="w-full max-w-xl overflow-hidden rounded-xl border border-[#1E2634] bg-[#11151D] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className="flex items-center gap-3 border-b border-[#1E2634] px-4 py-3">
          <Search className="h-4 w-4 shrink-0 text-[#858FA3]" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search commands, conversations, projects, or memory..."
            className="w-full bg-transparent text-sm text-[#E8ECF4] placeholder-[#858FA3] focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close command palette"
            className="rounded p-1 text-[#858FA3] hover:bg-[#171D27] hover:text-[#E8ECF4]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-96 overflow-y-auto p-2">
          {filtered.length === 0 ? (
            <div className="px-4 py-8 text-center text-sm text-[#858FA3]">
              No matching commands or records found.
            </div>
          ) : (
            filtered.map((item, index) => {
              const Icon = item.icon;
              const isActive = index === activeIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={item.action}
                  onMouseEnter={() => setActiveIndex(index)}
                  className={`flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-left transition-colors ${
                    isActive ? 'bg-[#171D27] text-[#E8ECF4]' : 'text-[#B8C1D4] hover:bg-[#171D27]/60'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <Icon
                      className={`h-4 w-4 shrink-0 ${
                        isActive ? 'text-[#648BFF]' : 'text-[#858FA3]'
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium">{item.label}</div>
                      {item.hint && (
                        <div className="truncate text-xs text-[#858FA3]">{item.hint}</div>
                      )}
                    </div>
                  </div>
                  <span className="shrink-0 font-mono text-[11px] text-[#858FA3]">
                    {item.group}
                  </span>
                </button>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-between border-t border-[#1E2634] bg-[#0D1017] px-4 py-2 text-[11px] text-[#858FA3]">
          <span>Navigate with Up/Down arrows and Enter</span>
          <span className="font-mono">Esc to close</span>
        </div>
      </div>
    </div>
  );
}
