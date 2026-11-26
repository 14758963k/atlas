import {
  Bot,
  CheckCircle2,
  Cpu,
  HardDrive,
  Info,
  Laptop,
  Save,
  Shield,
  Sliders,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import type {
  AgentDefinition,
  AgentId,
  AppView,
  AtlasSettings,
  LocalAgentBridgeStatus,
  ToolDefinition,
} from '../../shared/types';
import { api } from '../api/client';

type SettingsTab = 'general' | 'ai' | 'tools' | 'bridge' | 'about';

export function SettingsView({
  settings,
  agents,
  onSettingsUpdated,
  onNavigate,
}: {
  settings: AtlasSettings;
  agents: AgentDefinition[];
  onSettingsUpdated: (updated: AtlasSettings) => void;
  onNavigate?: (view: AppView) => void;
}) {
  const [tab, setTab] = useState<SettingsTab>('general');
  const [draft, setDraft] = useState<AtlasSettings>(settings);
  const [tools, setTools] = useState<ToolDefinition[]>([]);
  const [bridge, setBridge] = useState<LocalAgentBridgeStatus | null>(null);
  const [health, setHealth] = useState<{
    ok: boolean;
    version: string;
    geminiConfigured: boolean;
  } | null>(null);

  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  useEffect(() => {
    void Promise.all([api.listTools(), api.getLocalAgentStatus(), api.getHealth()])
      .then(([t, b, h]) => {
        setTools(t);
        setBridge(b);
        setHealth(h);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Failed to load settings metadata.');
      });
  }, []);

  const saveDraft = async (patch: Partial<AtlasSettings>) => {
    setSaving(true);
    setError(null);
    setSavedMsg(null);
    try {
      const updated = await api.updateSettings(patch);
      onSettingsUpdated(updated);
      const refreshedTools = await api.listTools();
      setTools(refreshedTools);
      const refreshedBridge = await api.getLocalAgentStatus();
      setBridge(refreshedBridge);
      setSavedMsg('Settings saved to SQLite.');
      setTimeout(() => setSavedMsg(null), 2400);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update settings.');
    } finally {
      setSaving(false);
    }
  };

  const toggleTool = (toolName: string) => {
    const exists = draft.tools.enabledTools.includes(toolName);
    const next = exists
      ? draft.tools.enabledTools.filter((t) => t !== toolName)
      : [...draft.tools.enabledTools, toolName];
    setDraft({
      ...draft,
      tools: { ...draft.tools, enabledTools: next },
    });
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-semibold tracking-tight text-[#E8ECF4]">
          Settings
        </h1>
        <p className="mt-1 text-sm text-[#858FA3]">
          Configure workspace appearance, Gemini model behavior, agent orchestration, tool
          permissions, and the future Windows Local Agent Bridge.
        </p>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-1 rounded-xl border border-[#1E2634] bg-[#11151D] p-1.5">
        {[
          { id: 'general' as const, label: 'Appearance & Profile', icon: Sliders },
          { id: 'ai' as const, label: 'AI & Agents', icon: Bot },
          { id: 'tools' as const, label: 'Memory & Tools', icon: Shield },
          { id: 'bridge' as const, label: 'Local Agent Bridge', icon: Laptop },
          { id: 'about' as const, label: 'Application Info', icon: Info },
        ].map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                active
                  ? 'bg-[#171D27] text-[#E8ECF4]'
                  : 'text-[#858FA3] hover:text-[#E8ECF4]'
              }`}
            >
              <Icon className={`h-3.5 w-3.5 ${active ? 'text-[#648BFF]' : 'text-[#858FA3]'}`} />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {error && (
        <div className="rounded-xl border border-[#EF6461]/40 bg-[#11151D] px-4 py-3 text-xs text-[#EF6461]">
          {error}
        </div>
      )}

      {savedMsg && (
        <div className="flex items-center gap-2 rounded-xl border border-[#35C98A]/40 bg-[#11151D] px-4 py-3 text-xs text-[#35C98A]">
          <CheckCircle2 className="h-4 w-4" />
          <span>{savedMsg}</span>
        </div>
      )}

      {/* Tab 1: Appearance & Profile */}
      {tab === 'general' && (
        <div className="space-y-6 rounded-xl border border-[#1E2634] bg-[#11151D] p-6">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-[#858FA3]">
                Operator Name
              </label>
              <input
                type="text"
                value={draft.profile.name}
                onChange={(e) =>
                  setDraft({ ...draft, profile: { ...draft.profile, name: e.target.value } })
                }
                className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-2 text-sm text-[#E8ECF4]"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[#858FA3]">Role Label</label>
              <input
                type="text"
                value={draft.profile.role}
                onChange={(e) =>
                  setDraft({ ...draft, profile: { ...draft.profile, role: e.target.value } })
                }
                className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-2 text-sm text-[#E8ECF4]"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[#858FA3]">
                Default Timezone
              </label>
              <input
                type="text"
                value={draft.profile.timezone}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    profile: { ...draft.profile, timezone: e.target.value },
                  })
                }
                placeholder="UTC or America/Los_Angeles"
                className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-2 font-mono text-sm text-[#E8ECF4]"
              />
            </div>
          </div>

          <div className="space-y-3 border-t border-[#1E2634] pt-5">
            <h2 className="font-display text-sm font-semibold text-[#E8ECF4]">Appearance</h2>

            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <div className="text-sm text-[#E8ECF4]">Interface Density</div>
                <div className="text-xs text-[#858FA3]">
                  Controls padding across workspace panels.
                </div>
              </div>
              <select
                value={draft.appearance.density}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    appearance: {
                      ...draft.appearance,
                      density: e.target.value as 'comfortable' | 'compact',
                    },
                  })
                }
                className="rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-1.5 text-xs text-[#E8ECF4]"
              >
                <option value="comfortable">Comfortable</option>
                <option value="compact">Compact</option>
              </select>
            </div>

            <label className="flex items-center justify-between gap-4 pt-2">
              <div>
                <div className="text-sm text-[#E8ECF4]">Show Operation Mode Labels</div>
                <div className="text-xs text-[#858FA3]">
                  Display whether ATLAS is Answering, Planning, Requesting Tools, or Reporting
                  Results.
                </div>
              </div>
              <input
                type="checkbox"
                checked={draft.appearance.showOperationMode}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    appearance: {
                      ...draft.appearance,
                      showOperationMode: e.target.checked,
                    },
                  })
                }
                className="h-4 w-4 accent-[#648BFF]"
              />
            </label>

            <label className="flex items-center justify-between gap-4 pt-2">
              <div>
                <div className="text-sm text-[#E8ECF4]">Code Block Line Numbers</div>
                <div className="text-xs text-[#858FA3]">
                  Render line numbers beside syntax-highlighted code blocks in chat.
                </div>
              </div>
              <input
                type="checkbox"
                checked={draft.appearance.codeLineNumbers}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    appearance: {
                      ...draft.appearance,
                      codeLineNumbers: e.target.checked,
                    },
                  })
                }
                className="h-4 w-4 accent-[#648BFF]"
              />
            </label>
          </div>

          <div className="flex justify-end border-t border-[#1E2634] pt-4">
            <button
              type="button"
              disabled={saving}
              onClick={() =>
                void saveDraft({ profile: draft.profile, appearance: draft.appearance })
              }
              className="inline-flex items-center gap-2 rounded-lg bg-[#648BFF] px-4 py-2 text-xs font-semibold text-[#090B10] hover:bg-[#7A9CFF] disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{saving ? 'Saving...' : 'Save Appearance & Profile'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Tab 2: AI & Agents */}
      {tab === 'ai' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#1E2634] bg-[#11151D] p-5">
            <div>
              <h2 className="font-display text-sm font-semibold text-[#E8ECF4]">
                Multi-Provider AI Infrastructure & Key Vault
              </h2>
              <p className="mt-1 text-xs text-[#858FA3]">
                Configure multiple AI providers, encrypted API keys, OmegaTech public routes, model
                discovery, and automatic fallback policies.
              </p>
            </div>
            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('providers')}
                className="inline-flex items-center gap-2 rounded-lg bg-[#648BFF] px-4 py-2 text-xs font-semibold text-[#090B10] hover:bg-[#7A9CFF] whitespace-nowrap"
              >
                <Cpu className="h-3.5 w-3.5" />
                <span>Open Providers & Key Vault</span>
              </button>
            )}
          </div>

          <div className="space-y-5 rounded-xl border border-[#1E2634] bg-[#11151D] p-6">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-[#858FA3]">
                  Gemini Model
                </label>
                <select
                  value={draft.ai.model}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      ai: {
                        ...draft.ai,
                        model: e.target.value as AtlasSettings['ai']['model'],
                      },
                    })
                  }
                  className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-2 font-mono text-xs text-[#E8ECF4]"
                >
                  <option value="gemini-4-hydrogen">gemini-4-hydrogen (Default)</option>
                  <option value="gemini-3.1-flash-lite">gemini-3.1-flash-lite (Fast)</option>
                  <option value="gemini-4-neon">gemini-4-neon (Paid key required)</option>
                  <option value="gemini-4-carbon">gemini-4-carbon (Paid key required)</option>
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-[#858FA3]">
                  Reasoning Depth
                </label>
                <select
                  value={draft.ai.thinkingLevel}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      ai: {
                        ...draft.ai,
                        thinkingLevel: e.target.value as AtlasSettings['ai']['thinkingLevel'],
                      },
                    })
                  }
                  className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-2 font-mono text-xs text-[#E8ECF4]"
                >
                  <option value="LOW">LOW (Fastest)</option>
                  <option value="MEDIUM">MEDIUM (Balanced)</option>
                  <option value="HIGH">HIGH (Deep Reasoning)</option>
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-[#858FA3]">
                  Default Agent
                </label>
                <select
                  value={draft.agents.defaultAgentId}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      agents: { defaultAgentId: e.target.value as AgentId },
                    })
                  }
                  className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-2 text-xs text-[#E8ECF4]"
                >
                  {agents.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[#858FA3]">
                Base System Instruction
              </label>
              <textarea
                rows={6}
                value={draft.ai.systemInstruction}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    ai: { ...draft.ai, systemInstruction: e.target.value },
                  })
                }
                className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] p-3 font-mono text-xs leading-relaxed text-[#E8ECF4]"
              />
            </div>

            <label className="flex items-center justify-between gap-4">
              <div>
                <div className="text-sm text-[#E8ECF4]">Stream Responses</div>
                <div className="text-xs text-[#858FA3]">
                  Stream tokens incrementally over Server-Sent Events.
                </div>
              </div>
              <input
                type="checkbox"
                checked={draft.ai.streamResponses}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    ai: { ...draft.ai, streamResponses: e.target.checked },
                  })
                }
                className="h-4 w-4 accent-[#648BFF]"
              />
            </label>

            <div className="flex justify-end border-t border-[#1E2634] pt-4">
              <button
                type="button"
                disabled={saving}
                onClick={() => void saveDraft({ ai: draft.ai, agents: draft.agents })}
                className="inline-flex items-center gap-2 rounded-lg bg-[#648BFF] px-4 py-2 text-xs font-semibold text-[#090B10] hover:bg-[#7A9CFF] disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{saving ? 'Saving...' : 'Save AI Configuration'}</span>
              </button>
            </div>
          </div>

          {/* Registered Agents Inspector */}
          <div className="rounded-xl border border-[#1E2634] bg-[#11151D] p-6">
            <h2 className="font-display text-sm font-semibold text-[#E8ECF4]">
              Registered Logical Agents ({agents.length})
            </h2>
            <p className="mt-1 text-xs text-[#858FA3]">
              Each agent uses its own system instructions, allowed tool subset, and orchestration
              role.
            </p>
            <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
              {agents.map((agent) => (
                <div
                  key={agent.id}
                  className="rounded-lg border border-[#1E2634] bg-[#090B10] p-4"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-display text-sm font-semibold text-[#E8ECF4]">
                      {agent.name}
                    </span>
                    <span className="font-mono text-xs text-[#648BFF]">{agent.id}</span>
                  </div>
                  <div className="mt-0.5 text-xs text-[#8D7BFF]">{agent.role}</div>
                  <p className="mt-2 text-xs leading-relaxed text-[#858FA3]">
                    {agent.description}
                  </p>
                  <div className="mt-3 font-mono text-[11px] text-[#858FA3]">
                    Tools: {agent.allowedTools.join(', ')}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Tab 3: Memory & Tools */}
      {tab === 'tools' && (
        <div className="space-y-5 rounded-xl border border-[#1E2634] bg-[#11151D] p-6">
          <label className="flex items-center justify-between gap-4">
            <div>
              <div className="text-sm font-medium text-[#E8ECF4]">
                Include Saved Memory in Agent Context
              </div>
              <div className="text-xs text-[#858FA3]">
                Inject user-approved persistent memories into Gemini system context.
              </div>
            </div>
            <input
              type="checkbox"
              checked={draft.ai.includeMemoryContext}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  ai: { ...draft.ai, includeMemoryContext: e.target.checked },
                })
              }
              className="h-4 w-4 accent-[#648BFF]"
            />
          </label>

          <label className="flex items-center justify-between gap-4 border-t border-[#1E2634] pt-4">
            <div>
              <div className="text-sm font-medium text-[#E8ECF4]">
                Require Explicit Approval for Workspace Write Tools
              </div>
              <div className="text-xs text-[#858FA3]">
                Recommended security safeguard. Write operations pause for confirmation before
                modifying files.
              </div>
            </div>
            <input
              type="checkbox"
              checked={draft.tools.requireApprovalForWrites}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  tools: { ...draft.tools, requireApprovalForWrites: e.target.checked },
                })
              }
              className="h-4 w-4 accent-[#648BFF]"
            />
          </label>

          <div className="border-t border-[#1E2634] pt-4">
            <h2 className="mb-3 font-display text-sm font-semibold text-[#E8ECF4]">
              Tool Permissions
            </h2>
            <div className="divide-y divide-[#1E2634] rounded-lg border border-[#1E2634] bg-[#090B10]">
              {tools.map((t) => {
                const enabled = draft.tools.enabledTools.includes(t.name);
                return (
                  <label
                    key={t.name}
                    className="flex items-center justify-between gap-4 px-4 py-3"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-[#E8ECF4]">
                          {t.name}
                        </span>
                        <span
                          className={`text-[11px] ${
                            t.requiresApproval ? 'text-[#F0B45C]' : 'text-[#35C98A]'
                          }`}
                        >
                          {t.requiresApproval ? 'Write · Approval Required' : 'Read-only'}
                        </span>
                      </div>
                      <div className="mt-0.5 text-xs text-[#858FA3]">{t.description}</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={enabled}
                      onChange={() => toggleTool(t.name)}
                      className="h-4 w-4 shrink-0 accent-[#648BFF]"
                    />
                  </label>
                );
              })}
            </div>
          </div>

          <div className="flex justify-end border-t border-[#1E2634] pt-4">
            <button
              type="button"
              disabled={saving}
              onClick={() => void saveDraft({ ai: draft.ai, tools: draft.tools })}
              className="inline-flex items-center gap-2 rounded-lg bg-[#648BFF] px-4 py-2 text-xs font-semibold text-[#090B10] hover:bg-[#7A9CFF] disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{saving ? 'Saving...' : 'Save Permissions'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Tab 4: Local Agent Bridge (Architecture Contract Only) */}
      {tab === 'bridge' && (
        <div className="space-y-6 rounded-xl border border-[#1E2634] bg-[#11151D] p-6">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#1E2634] pb-5">
            <div>
              <h2 className="font-display text-base font-semibold text-[#E8ECF4]">
                Windows Local Agent Bridge
              </h2>
              <p className="mt-1 max-w-2xl text-xs leading-relaxed text-[#858FA3]">
                Architectural interface for a separately installed, permission-controlled Windows
                companion daemon. Browser-hosted ATLAS never accesses native Windows filesystems or
                processes directly.
              </p>
            </div>

            <div className="rounded-lg border border-[#1E2634] bg-[#090B10] px-3.5 py-2 text-right">
              <div className="text-[11px] text-[#858FA3]">Connection Status</div>
              <div className="mt-0.5 font-mono text-xs font-semibold text-[#F0B45C]">
                Disconnected
              </div>
            </div>
          </div>

          {bridge && (
            <div className="rounded-lg border border-[#1E2634] bg-[#090B10] p-4 text-xs text-[#C7D0E0]">
              {bridge.message}
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-[#858FA3]">
                Companion WebSocket Endpoint (Localhost Only)
              </label>
              <input
                type="text"
                value={draft.localAgent.endpointUrl}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    localAgent: { ...draft.localAgent, endpointUrl: e.target.value },
                  })
                }
                className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-2 font-mono text-xs text-[#E8ECF4]"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[#858FA3]">
                Bridge Protocol Contract Version
              </label>
              <input
                type="text"
                readOnly
                value={draft.localAgent.protocolVersion}
                className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-2 font-mono text-xs text-[#858FA3]"
              />
            </div>
          </div>

          {bridge && (
            <div>
              <h3 className="mb-3 font-display text-sm font-semibold text-[#E8ECF4]">
                Future Companion Capability Contract
              </h3>
              <div className="divide-y divide-[#1E2634] rounded-lg border border-[#1E2634] bg-[#090B10]">
                {bridge.capabilities.map((cap) => (
                  <div
                    key={cap.id}
                    className="flex flex-wrap items-center justify-between gap-4 px-4 py-3"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-[#E8ECF4]">{cap.name}</span>
                        <span className="font-mono text-[11px] text-[#858FA3]">
                          {cap.permissionScope}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-[#858FA3]">{cap.description}</p>
                    </div>
                    <div className="shrink-0 text-right font-mono text-[11px] text-[#858FA3]">
                      <div>
                        {cap.requiresInteractiveApproval ? 'Interactive Approval' : 'Scoped Read'}
                      </div>
                      <div className="text-[#858FA3]">Not active in v0.2.0</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex justify-end border-t border-[#1E2634] pt-4">
            <button
              type="button"
              disabled={saving}
              onClick={() => void saveDraft({ localAgent: draft.localAgent })}
              className="inline-flex items-center gap-2 rounded-lg bg-[#648BFF] px-4 py-2 text-xs font-semibold text-[#090B10] hover:bg-[#7A9CFF] disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{saving ? 'Saving...' : 'Save Bridge Endpoint'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Tab 5: Application Info */}
      {tab === 'about' && (
        <div className="rounded-xl border border-[#1E2634] bg-[#11151D] p-6">
          <h2 className="font-display text-base font-semibold text-[#E8ECF4]">
            ATLAS Workspace Runtime
          </h2>
          <div className="mt-4 divide-y divide-[#1E2634] rounded-lg border border-[#1E2634] bg-[#090B10] text-xs">
            <div className="flex items-center justify-between px-4 py-3">
              <span className="flex items-center gap-2 text-[#858FA3]">
                <Cpu className="h-3.5 w-3.5" />
                <span>Application Version</span>
              </span>
              <span className="font-mono text-[#E8ECF4]">
                {health?.version ?? '0.2.0'}
              </span>
            </div>
            <div className="flex items-center justify-between px-4 py-3">
              <span className="flex items-center gap-2 text-[#858FA3]">
                <HardDrive className="h-3.5 w-3.5" />
                <span>Database Engine</span>
              </span>
              <span className="font-mono text-[#E8ECF4]">SQLite (WAL mode)</span>
            </div>
            <div className="flex items-center justify-between px-4 py-3">
              <span className="flex items-center gap-2 text-[#858FA3]">
                <Bot className="h-3.5 w-3.5" />
                <span>Server Gemini API Key</span>
              </span>
              <span
                className={`font-mono ${
                  health?.geminiConfigured ? 'text-[#35C98A]' : 'text-[#F0B45C]'
                }`}
              >
                {health?.geminiConfigured
                  ? 'Configured via server environment'
                  : 'Optional (use Providers & Key Vault or GEMINI_API_KEY)'}
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
