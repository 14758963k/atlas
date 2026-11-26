import {
  Check,
  FileText,
  Folder,
  Play,
  RefreshCw,
  ShieldAlert,
  Wrench,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import type {
  ToolDefinition,
  ToolExecutionRecord,
  WorkspaceFileEntry,
} from '../../shared/types';
import { api } from '../api/client';

export function ToolsView({ onDataMutated }: { onDataMutated: () => void }) {
  const [tools, setTools] = useState<ToolDefinition[]>([]);
  const [executions, setExecutions] = useState<ToolExecutionRecord[]>([]);
  const [workspaceFiles, setWorkspaceFiles] = useState<WorkspaceFileEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedToolName, setSelectedToolName] = useState<string>('get_current_time');
  const [paramValues, setParamValues] = useState<Record<string, string>>({});
  const [runningTool, setRunningTool] = useState(false);

  const [statusFilter, setStatusFilter] = useState('all');
  const [selectedExecution, setSelectedExecution] = useState<ToolExecutionRecord | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [previewFile, setPreviewFile] = useState<{
    path: string;
    content: string;
  } | null>(null);

  const loadAll = async () => {
    setLoading(true);
    setError(null);
    try {
      const [toolList, execList, files] = await Promise.all([
        api.listTools(),
        api.listToolExecutions({ status: statusFilter, limit: 100 }),
        api.listWorkspaceFiles(),
      ]);
      setTools(toolList);
      setExecutions(execList);
      setWorkspaceFiles(files);
      if (execList.length > 0 && !selectedExecution) {
        setSelectedExecution(execList[0]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load tool workspace.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, [statusFilter]);

  const selectedTool = tools.find((t) => t.name === selectedToolName) ?? tools[0];

  useEffect(() => {
    if (!selectedTool) return;
    const defaults: Record<string, string> = {};
    for (const p of selectedTool.parameters) {
      defaults[p.name] = p.defaultValue ?? '';
    }
    setParamValues(defaults);
  }, [selectedToolName, tools.length]);

  const handleRunTool = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTool) return;
    setRunningTool(true);
    setError(null);
    try {
      const args: Record<string, unknown> = {};
      for (const param of selectedTool.parameters) {
        const val = paramValues[param.name] ?? '';
        if (val.trim().length > 0) {
          args[param.name] = val;
        }
      }
      const record = await api.executeTool(selectedTool.name, args);
      setSelectedExecution(record);
      await loadAll();
      onDataMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Tool execution failed.');
    } finally {
      setRunningTool(false);
    }
  };

  const handleApprove = async (id: string) => {
    setBusyId(id);
    setError(null);
    try {
      const updated = await api.approveToolExecution(id);
      setSelectedExecution(updated);
      await loadAll();
      onDataMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Approval failed.');
    } finally {
      setBusyId(null);
    }
  };

  const handleReject = async (id: string) => {
    setBusyId(id);
    setError(null);
    try {
      const updated = await api.rejectToolExecution(id, 'Rejected in Tool Inspector.');
      setSelectedExecution(updated);
      await loadAll();
      onDataMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Rejection failed.');
    } finally {
      setBusyId(null);
    }
  };

  const handleInspectFile = async (relativePath: string) => {
    setError(null);
    try {
      const record = await api.executeTool('read_workspace_file', { path: relativePath });
      if (record.status === 'completed' && record.result && typeof record.result === 'object') {
        const res = record.result as { path: string; content: string };
        setPreviewFile({ path: res.path, content: res.content });
      }
      setSelectedExecution(record);
      await loadAll();
      onDataMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to read workspace file.');
    }
  };

  const pendingApprovals = executions.filter((e) => e.status === 'pending_approval');

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[#E8ECF4]">
            Tools & Execution Inspector
          </h1>
          <p className="mt-1 text-sm text-[#858FA3]">
            Safe, workspace-confined tool registry with explicit write approval controls and
            execution telemetry.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadAll()}
          className="inline-flex items-center gap-2 rounded-lg border border-[#1E2634] bg-[#11151D] px-3.5 py-2 text-xs font-medium text-[#E8ECF4] hover:bg-[#171D27]"
        >
          <RefreshCw className="h-3.5 w-3.5 text-[#858FA3]" />
          <span>Refresh</span>
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-[#EF6461]/40 bg-[#11151D] px-4 py-3 text-xs text-[#EF6461]">
          {error}
        </div>
      )}

      {/* Pending Approvals Queue */}
      {pendingApprovals.length > 0 && (
        <section className="rounded-xl border border-[#F0B45C]/40 bg-[#11151D]">
          <div className="flex items-center gap-2 border-b border-[#1E2634] px-5 py-3.5">
            <ShieldAlert className="h-4 w-4 text-[#F0B45C]" />
            <h2 className="font-display text-sm font-semibold text-[#E8ECF4]">
              Awaiting Approval ({pendingApprovals.length})
            </h2>
          </div>
          <div className="divide-y divide-[#1E2634]">
            {pendingApprovals.map((item) => (
              <div
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-sm font-semibold text-[#E8ECF4]">
                      {item.toolName}
                    </span>
                    <span className="font-mono text-xs text-[#858FA3]">
                      {new Date(item.createdAt).toLocaleString()}
                    </span>
                  </div>
                  <pre className="mt-1.5 max-h-24 overflow-auto rounded bg-[#090B10] p-2 font-mono text-[11px] text-[#C7D0E0]">
                    {JSON.stringify(item.input, null, 2)}
                  </pre>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    disabled={busyId === item.id}
                    onClick={() => void handleReject(item.id)}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#1E2634] bg-[#171D27] px-3 py-1.5 text-xs font-medium text-[#E8ECF4] hover:border-[#EF6461] hover:text-[#EF6461] disabled:opacity-50"
                  >
                    <X className="h-3.5 w-3.5" />
                    <span>Reject</span>
                  </button>
                  <button
                    type="button"
                    disabled={busyId === item.id}
                    onClick={() => void handleApprove(item.id)}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#35C98A] px-3.5 py-1.5 text-xs font-semibold text-[#090B10] hover:bg-[#4AD89B] disabled:opacity-50"
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>{busyId === item.id ? 'Executing...' : 'Approve & Execute'}</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Top Grid: Manual Tool Runner + Confined Workspace Browser */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Registered Tools Runner */}
        <section className="rounded-xl border border-[#1E2634] bg-[#11151D] p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-display text-sm font-semibold text-[#E8ECF4]">
              Registered Tools ({tools.length})
            </h2>
            {selectedTool && (
              <span
                className={`text-xs font-medium ${
                  selectedTool.requiresApproval ? 'text-[#F0B45C]' : 'text-[#35C98A]'
                }`}
              >
                {selectedTool.requiresApproval ? 'Approval gated write' : 'Safe read-only'}
              </span>
            )}
          </div>

          <form onSubmit={handleRunTool} className="space-y-4">
            <div>
              <label className="mb-1 block text-xs font-medium text-[#858FA3]">Select Tool</label>
              <select
                value={selectedToolName}
                onChange={(e) => setSelectedToolName(e.target.value)}
                className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-2 font-mono text-xs text-[#E8ECF4]"
              >
                {tools.map((t) => (
                  <option key={t.name} value={t.name}>
                    {t.name} {!t.enabled ? '(Disabled)' : ''}
                  </option>
                ))}
              </select>
            </div>

            {selectedTool && (
              <>
                <p className="text-xs leading-relaxed text-[#858FA3]">
                  {selectedTool.description}
                </p>

                {selectedTool.parameters.map((param) => (
                  <div key={param.name}>
                    <label className="mb-1 flex items-center gap-1.5 text-xs font-medium text-[#E8ECF4]">
                      <span className="font-mono">{param.name}</span>
                      <span className="text-[#858FA3]">
                        ({param.required ? 'required' : 'optional'})
                      </span>
                    </label>
                    {param.name === 'content' ? (
                      <textarea
                        rows={4}
                        required={param.required}
                        value={paramValues[param.name] ?? ''}
                        onChange={(e) =>
                          setParamValues((prev) => ({
                            ...prev,
                            [param.name]: e.target.value,
                          }))
                        }
                        placeholder={param.description}
                        className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-2 font-mono text-xs text-[#E8ECF4]"
                      />
                    ) : (
                      <input
                        type="text"
                        required={param.required}
                        value={paramValues[param.name] ?? ''}
                        onChange={(e) =>
                          setParamValues((prev) => ({
                            ...prev,
                            [param.name]: e.target.value,
                          }))
                        }
                        placeholder={param.description}
                        className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-2 font-mono text-xs text-[#E8ECF4]"
                      />
                    )}
                  </div>
                ))}

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={runningTool || !selectedTool.enabled}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#648BFF] px-4 py-2 text-xs font-semibold text-[#090B10] hover:bg-[#7A9CFF] disabled:opacity-50"
                  >
                    <Play className="h-3.5 w-3.5" />
                    <span>
                      {runningTool
                        ? 'Running...'
                        : selectedTool.requiresApproval
                          ? 'Queue Approval Request'
                          : 'Execute Tool'}
                    </span>
                  </button>
                </div>
              </>
            )}
          </form>
        </section>

        {/* Confined Workspace Files Browser */}
        <section className="flex flex-col rounded-xl border border-[#1E2634] bg-[#11151D]">
          <div className="flex items-center justify-between border-b border-[#1E2634] px-5 py-3.5">
            <h2 className="font-display text-sm font-semibold text-[#E8ECF4]">
              Application Workspace Files
            </h2>
            <span className="font-mono text-xs text-[#858FA3] tabular-nums">
              {workspaceFiles.length} entries
            </span>
          </div>

          <div className="max-h-72 flex-1 divide-y divide-[#1E2634] overflow-y-auto">
            {workspaceFiles.length === 0 ? (
              <div className="px-5 py-10 text-center text-xs text-[#858FA3]">
                Workspace directory is empty.
              </div>
            ) : (
              workspaceFiles.map((entry) => (
                <div
                  key={entry.path}
                  className="flex items-center justify-between gap-3 px-5 py-2.5 text-xs"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    {entry.type === 'directory' ? (
                      <Folder className="h-4 w-4 shrink-0 text-[#8D7BFF]" />
                    ) : (
                      <FileText className="h-4 w-4 shrink-0 text-[#648BFF]" />
                    )}
                    <span className="truncate font-mono text-[#E8ECF4]">{entry.path}</span>
                  </div>

                  <div className="flex shrink-0 items-center gap-3">
                    {entry.type === 'file' && (
                      <>
                        <span className="font-mono text-[#858FA3] tabular-nums">
                          {entry.sizeBytes} B
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleInspectFile(entry.path)}
                          className="rounded border border-[#1E2634] bg-[#171D27] px-2.5 py-1 text-[11px] font-medium text-[#E8ECF4] hover:border-[#648BFF]"
                        >
                          Read
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>

          {previewFile && (
            <div className="border-t border-[#1E2634] bg-[#090B10] p-4">
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="font-mono font-semibold text-[#648BFF]">
                  {previewFile.path}
                </span>
                <button
                  type="button"
                  onClick={() => setPreviewFile(null)}
                  className="text-[#858FA3] hover:text-[#E8ECF4]"
                >
                  Close preview
                </button>
              </div>
              <pre className="max-h-44 overflow-auto whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-[#C7D0E0]">
                {previewFile.content}
              </pre>
            </div>
          )}
        </section>
      </div>

      {/* Execution Audit History & Inspector */}
      <section className="rounded-xl border border-[#1E2634] bg-[#11151D]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1E2634] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Wrench className="h-4 w-4 text-[#648BFF]" />
            <h2 className="font-display text-sm font-semibold text-[#E8ECF4]">
              Tool Execution Inspector
            </h2>
          </div>

          <select
            aria-label="Filter executions by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-1.5 text-xs text-[#E8ECF4]"
          >
            <option value="all">All Statuses</option>
            <option value="pending_approval">Pending Approval</option>
            <option value="completed">Completed</option>
            <option value="failed">Failed</option>
            <option value="rejected">Rejected</option>
          </select>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-5">
          <div className="max-h-96 divide-y divide-[#1E2634] overflow-y-auto border-b border-[#1E2634] lg:col-span-3 lg:border-b-0 lg:border-r">
            {loading ? (
              <div className="space-y-2 p-4">
                <div className="h-12 animate-pulse rounded bg-[#171D27]" />
                <div className="h-12 animate-pulse rounded bg-[#171D27]" />
              </div>
            ) : executions.length === 0 ? (
              <div className="px-5 py-12 text-center text-xs text-[#858FA3]">
                No tool executions recorded yet. Run a tool above or ask an agent in Chat.
              </div>
            ) : (
              executions.map((exec) => {
                const isSelected = selectedExecution?.id === exec.id;
                const statusTone =
                  exec.status === 'completed'
                    ? 'text-[#35C98A]'
                    : exec.status === 'pending_approval'
                      ? 'text-[#F0B45C]'
                      : exec.status === 'failed' || exec.status === 'rejected'
                        ? 'text-[#EF6461]'
                        : 'text-[#648BFF]';

                return (
                  <button
                    key={exec.id}
                    type="button"
                    onClick={() => setSelectedExecution(exec)}
                    className={`flex w-full items-center justify-between gap-4 px-5 py-3 text-left transition-colors ${
                      isSelected ? 'bg-[#171D27]' : 'hover:bg-[#171D27]/50'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="truncate font-mono text-xs font-semibold text-[#E8ECF4]">
                        {exec.toolName}
                      </div>
                      <div className="mt-0.5 flex items-center gap-2 text-[11px] text-[#858FA3]">
                        <span className={statusTone}>{exec.status.replaceAll('_', ' ')}</span>
                        <span aria-hidden="true">·</span>
                        <span>{exec.agentId} agent</span>
                        {exec.durationMs !== null && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">{exec.durationMs}ms</span>
                          </>
                        )}
                      </div>
                    </div>

                    <span className="shrink-0 font-mono text-[11px] text-[#858FA3] tabular-nums">
                      {new Date(exec.createdAt).toLocaleTimeString()}
                    </span>
                  </button>
                );
              })
            )}
          </div>

          <div className="p-5 lg:col-span-2">
            {!selectedExecution ? (
              <div className="py-10 text-center text-xs text-[#858FA3]">
                Select an execution record to inspect input parameters, timing, and output.
              </div>
            ) : (
              <div className="space-y-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-sm font-semibold text-[#E8ECF4]">
                    {selectedExecution.toolName}
                  </span>
                  <span className="font-mono text-[#858FA3] tabular-nums">
                    {selectedExecution.durationMs !== null
                      ? `${selectedExecution.durationMs}ms`
                      : 'Not executed'}
                  </span>
                </div>

                <div className="space-y-1 text-[#858FA3] font-mono text-[11px]">
                  <div>Status: {selectedExecution.status}</div>
                  <div>Created: {new Date(selectedExecution.createdAt).toLocaleString()}</div>
                  {selectedExecution.executedAt && (
                    <div>Executed: {new Date(selectedExecution.executedAt).toLocaleString()}</div>
                  )}
                </div>

                <div>
                  <div className="mb-1 text-[#858FA3]">Input Parameters</div>
                  <pre className="max-h-36 overflow-auto rounded-lg border border-[#1E2634] bg-[#090B10] p-2.5 font-mono text-[11px] text-[#E8ECF4]">
                    {JSON.stringify(selectedExecution.input, null, 2)}
                  </pre>
                </div>

                {selectedExecution.result !== null && (
                  <div>
                    <div className="mb-1 text-[#858FA3]">Result</div>
                    <pre className="max-h-48 overflow-auto rounded-lg border border-[#1E2634] bg-[#090B10] p-2.5 font-mono text-[11px] text-[#35C98A]">
                      {JSON.stringify(selectedExecution.result, null, 2)}
                    </pre>
                  </div>
                )}

                {selectedExecution.errorMessage && (
                  <div>
                    <div className="mb-1 text-[#EF6461]">Error / Notice</div>
                    <div className="rounded-lg border border-[#EF6461]/40 bg-[#090B10] p-2.5 font-mono text-[11px] text-[#EF6461]">
                      {selectedExecution.errorMessage}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
