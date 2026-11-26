import { Activity, RefreshCw, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ActivityLogEntry } from '../../shared/types';
import { api } from '../api/client';

export function ActivityView() {
  const [entries, setEntries] = useState<ActivityLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [severity, setSeverity] = useState('all');
  const [eventType, setEventType] = useState('all');
  const [search, setSearch] = useState('');

  const loadActivity = async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await api.listActivity({
        severity,
        eventType,
        search: search.trim() || undefined,
        limit: 200,
      });
      setEntries(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load activity log.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadActivity();
    }, 120);
    return () => clearTimeout(timer);
  }, [severity, eventType, search]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[#E8ECF4]">
            Activity Log
          </h1>
          <p className="mt-1 text-sm text-[#858FA3]">
            Chronological audit log of conversations, tasks, tool executions, approvals, memory,
            and errors.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadActivity()}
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

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#1E2634] bg-[#11151D] p-3">
        <div className="flex flex-wrap items-center gap-1">
          {['all', 'info', 'success', 'warning', 'error'].map((sev) => (
            <button
              key={sev}
              type="button"
              onClick={() => setSeverity(sev)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium capitalize transition-colors ${
                severity === sev
                  ? 'bg-[#171D27] text-[#E8ECF4]'
                  : 'text-[#858FA3] hover:text-[#E8ECF4]'
              }`}
            >
              {sev === 'all' ? 'All Severities' : sev}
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
              placeholder="Filter activity..."
              className="rounded-lg border border-[#1E2634] bg-[#090B10] py-1.5 pl-8 pr-3 text-xs text-[#E8ECF4] placeholder-[#858FA3] focus:border-[#648BFF] focus:outline-none"
            />
          </div>

          <select
            aria-label="Filter by event type"
            value={eventType}
            onChange={(e) => setEventType(e.target.value)}
            className="rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-1.5 text-xs text-[#E8ECF4]"
          >
            <option value="all">All Event Types</option>
            <option value="conversation_created">Conversation Created</option>
            <option value="task_created">Task Created</option>
            <option value="task_updated">Task Updated</option>
            <option value="tool_requested">Tool Requested</option>
            <option value="tool_executed">Tool Executed</option>
            <option value="tool_approved">Tool Approved</option>
            <option value="tool_rejected">Tool Rejected</option>
            <option value="memory_created">Memory Created</option>
            <option value="project_created">Project Created</option>
            <option value="settings_updated">Settings Updated</option>
            <option value="error">Errors</option>
          </select>
        </div>
      </div>

      {/* Feed */}
      <div className="rounded-xl border border-[#1E2634] bg-[#11151D]">
        {loading ? (
          <div className="space-y-3 p-4">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="h-14 animate-pulse rounded-lg bg-[#171D27]" />
            ))}
          </div>
        ) : entries.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <Activity className="mx-auto h-8 w-8 text-[#858FA3]" />
            <h3 className="mt-3 font-display text-sm font-semibold text-[#E8ECF4]">
              No matching activity entries
            </h3>
            <p className="mt-1 text-xs text-[#858FA3]">
              Actions across ATLAS are persisted here with UTC timestamps.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[#1E2634]">
            {entries.map((entry) => {
              const sevColor =
                entry.severity === 'error'
                  ? 'text-[#EF6461]'
                  : entry.severity === 'warning'
                    ? 'text-[#F0B45C]'
                    : entry.severity === 'success'
                      ? 'text-[#35C98A]'
                      : 'text-[#648BFF]';

              return (
                <div
                  key={entry.id}
                  className="flex flex-col justify-between gap-2 px-5 py-3.5 sm:flex-row sm:items-center"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-[#E8ECF4]">{entry.title}</div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-[#858FA3]">
                      <span className={`font-medium ${sevColor}`}>
                        {entry.eventType.replaceAll('_', ' ')}
                      </span>
                      {entry.details && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="break-all font-mono text-[11px]">{entry.details}</span>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="shrink-0 font-mono text-xs text-[#858FA3] tabular-nums">
                    {new Date(entry.createdAt).toLocaleString()}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
