'use client';

import * as React from 'react';
import { Activity, Ban, Check, Hand, TriangleAlert, UserRound, Waypoints } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export type ActivityOutcome = 'success' | 'refused' | 'approval' | 'failed';

export interface ActivityEvent {
  id: string;
  /** When it happened (ISO 8601). */
  time: string;
  /** The event type of the audit log, for example `oauth.token_exchange`. */
  type: string;
  /** The event in plain words. */
  summary: string;
  outcome: ActivityOutcome;
  /** The reason of a refusal or a failure. */
  reason?: string | null;
  /** The person that the agent acted for. */
  onBehalfOf?: string | null;
  /** Events with the same task are shown as one group. */
  taskId?: string | null;
  taskName?: string | null;
  /** The trace ID that LumoAuth stored with the audit row. */
  traceId?: string | null;
}

/**
 * Maps a row of `GET /admin/audit-logs` to an event. The row has a type, an
 * outcome and sometimes a message. Pass `summary` to say it in the words of
 * your product, and set the task and the person yourself when you know them.
 */
export function fromAuditLog(row: Record<string, any>, summary?: string): ActivityEvent {
  const type = String(row.eventType ?? 'event');
  const refused = row.status === 'failure';
  const text = summary ?? row.message ?? `${type.replace(/[._]/g, ' ')}${row.targetName && row.targetName !== row.actorName ? `: ${row.targetName}` : ''}`;
  return {
    id: String(row.id),
    time: row.createdAt,
    type,
    summary: text,
    outcome: refused
      ? row.severity === 'warning' || row.action === 'deny' ? 'refused' : 'failed'
      : /^jit\.(permission_|hitl_)/.test(type) ? 'approval' : 'success',
    traceId: row.traceId ?? null,
  };
}

const OUTCOME = {
  success: { icon: Check, tone: 'text-emerald-700 dark:text-emerald-400', label: 'Allowed' },
  refused: { icon: Ban, tone: 'text-red-700 dark:text-red-400', label: 'Refused' },
  approval: { icon: Hand, tone: 'text-amber-800 dark:text-amber-400', label: 'Approval' },
  failed: { icon: TriangleAlert, tone: 'text-red-700 dark:text-red-400', label: 'Failed' },
} as const;

type Filter = 'all' | 'refused' | 'approval';

export interface AgentActivityProps {
  /** The events, newest first. */
  events: ActivityEvent[];
  /** Builds the link to a trace in your tracing tool. */
  traceHref?: (traceId: string) => string;
  /** Load older events. The button appears when you pass it. */
  onLoadMore?: () => void;
  className?: string;
}

export function AgentActivity({ events, traceHref, onLoadMore, className }: AgentActivityProps) {
  const [filter, setFilter] = React.useState<Filter>('all');
  const shown = events.filter((e) => filter === 'all' || (filter === 'refused' ? e.outcome === 'refused' || e.outcome === 'failed' : e.outcome === 'approval'));

  // Group neighbours that belong to one task, and keep the order of time.
  const groups: Array<{ key: string; name: string | null; events: ActivityEvent[] }> = [];
  for (const event of shown) {
    const last = groups[groups.length - 1];
    if (last && event.taskId && last.key === event.taskId) last.events.push(event);
    else groups.push({ key: event.taskId ?? event.id, name: event.taskId ? event.taskName ?? event.taskId : null, events: [event] });
  }
  const refusals = events.filter((e) => e.outcome === 'refused' || e.outcome === 'failed').length;
  const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  return (
    <section className={cn('w-full max-w-xl rounded-xl border bg-card text-sm text-card-foreground shadow-sm', className)} aria-label="Agent activity">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
        <h2 className="flex items-center gap-2 font-semibold">
          <Activity className="size-4" aria-hidden="true" />
          Activity
        </h2>
        <div className="flex gap-1" role="group" aria-label="Filter">
          {([['all', 'All'], ['refused', `Refused${refusals ? ` (${refusals})` : ''}`], ['approval', 'Approvals']] as const).map(([key, label]) => (
            <Button key={key} size="sm" variant={filter === key ? 'secondary' : 'ghost'} aria-pressed={filter === key} onClick={() => setFilter(key)}>
              {label}
            </Button>
          ))}
        </div>
      </header>

      {shown.length === 0 ? (
        <p className="px-4 py-10 text-center text-muted-foreground">
          {events.length === 0 ? 'This agent has done nothing yet.' : 'No event matches this filter.'}
        </p>
      ) : (
        <div className="grid">
          {groups.map((group) => (
            <div key={`${group.key}-${group.events[0].id}`} className="border-b last:border-b-0">
              {group.name && (
                <p className="flex items-center gap-2 bg-muted/40 px-4 py-1.5 text-xs font-medium text-muted-foreground">
                  Task <span className="font-mono">{group.name}</span>
                </p>
              )}
              <ol>
                {group.events.map((event) => {
                  const { icon: Icon, tone, label } = OUTCOME[event.outcome];
                  return (
                    <li key={event.id} className="flex gap-3 px-4 py-2.5">
                      <span className={cn('mt-0.5 flex size-5 shrink-0 items-center justify-center', tone)} title={label}>
                        <Icon className="size-4" aria-hidden="true" />
                        <span className="sr-only">{label}:</span>
                      </span>
                      <div className="grid min-w-0 flex-1 gap-0.5">
                        <p>{event.summary}</p>
                        {event.reason && <p className={tone}>{event.reason}</p>}
                        <p className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                          <time dateTime={event.time} className="tabular-nums" suppressHydrationWarning>{clock(event.time)}</time>
                          <span className="font-mono">{event.type}</span>
                          {event.onBehalfOf && (
                            <span className="flex items-center gap-1">
                              <UserRound className="size-3" aria-hidden="true" />
                              {event.onBehalfOf}
                            </span>
                          )}
                          {event.traceId && traceHref && (
                            <a href={traceHref(event.traceId)} className="flex items-center gap-1 underline underline-offset-4 hover:text-foreground">
                              <Waypoints className="size-3" aria-hidden="true" />
                              Trace
                            </a>
                          )}
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ol>
            </div>
          ))}
        </div>
      )}

      {onLoadMore && shown.length > 0 && (
        <footer className="border-t p-2 text-center">
          <Button variant="ghost" size="sm" onClick={onLoadMore}>
            Show older events
          </Button>
        </footer>
      )}
    </section>
  );
}
