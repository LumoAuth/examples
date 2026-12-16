'use client';

import * as React from 'react';
import { Bot, Inbox } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ApprovalRequest, type ApprovalRequestData } from '@/components/approval-request';
import { cn } from '@/lib/utils';

type Filter = 'all' | 'urgent';

export interface ApprovalsInboxProps {
  /** The pending requests, newest first. */
  requests: ApprovalRequestData[];
  /** Called with the note of the approver. Throw an Error when the decision was refused: its message appears on the request. */
  onApprove?: (id: string, note: string) => void | Promise<void>;
  onDeny?: (id: string, note: string) => void | Promise<void>;
  /** Shown while the first page loads. */
  loading?: boolean;
  /** Shown in place of the list when it could not be loaded. */
  error?: string;
  className?: string;
}

const URGENT = new Set(['high', 'critical']);

function timeLeft(expiresAt: string | null | undefined, now: number | null) {
  if (!expiresAt || now === null) return null;
  const left = Math.max(0, Math.round((new Date(expiresAt).getTime() - now) / 60_000));
  return left === 0 ? 'expires now' : `${left} min left`;
}

export function ApprovalsInbox({ requests, onApprove, onDeny, loading, error, className }: ApprovalsInboxProps) {
  const [filter, setFilter] = React.useState<Filter>('all');
  const [selected, setSelected] = React.useState<string | null>(null);
  // The clock is read after the first render, so that a server can render the list.
  const [now, setNow] = React.useState<number | null>(null);
  React.useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const shown = requests.filter((r) => filter === 'all' || URGENT.has(String(r.impact ?? '').toLowerCase()));
  // Keep a valid selection when the list changes under the reader.
  const current = shown.find((r) => r.id === selected) ?? shown[0] ?? null;
  const urgent = requests.filter((r) => URGENT.has(String(r.impact ?? '').toLowerCase())).length;

  return (
    <section className={cn('w-full max-w-4xl rounded-xl border bg-card text-card-foreground shadow-sm', className)} aria-label="Approvals">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <Inbox className="size-4" aria-hidden="true" />
          Approvals
          <Badge variant="secondary" className="tabular-nums">{requests.length}</Badge>
        </h2>
        <div className="flex gap-1" role="group" aria-label="Filter">
          <Button size="sm" variant={filter === 'all' ? 'secondary' : 'ghost'} aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>
            All
          </Button>
          <Button size="sm" variant={filter === 'urgent' ? 'secondary' : 'ghost'} aria-pressed={filter === 'urgent'} onClick={() => setFilter('urgent')}>
            High impact{urgent > 0 ? ` (${urgent})` : ''}
          </Button>
        </div>
      </header>

      {error ? (
        <p className="p-6 text-sm text-destructive" role="alert">{error}</p>
      ) : loading ? (
        <p className="p-6 text-sm text-muted-foreground" role="status">Loading the requests…</p>
      ) : shown.length === 0 ? (
        <div className="grid justify-items-center gap-1 px-6 py-12 text-center">
          <Inbox className="size-6 text-muted-foreground" aria-hidden="true" />
          <p className="text-sm font-medium">Nothing waits for you</p>
          <p className="text-sm text-muted-foreground">
            {filter === 'all' ? 'A new request appears here as soon as an agent asks.' : 'No request with a high impact is open.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-[minmax(0,17rem)_minmax(0,1fr)]">
          <ul className="max-h-[32rem] overflow-y-auto border-b md:border-r md:border-b-0" aria-label="Pending requests">
            {shown.map((r) => {
              const active = r.id === current?.id;
              return (
                <li key={r.id}>
                  <button
                    type="button"
                    aria-current={active}
                    onClick={() => setSelected(r.id)}
                    className={cn(
                      'grid w-full grid-cols-1 gap-1 border-b px-4 py-3 text-left text-sm outline-none last:border-b-0 hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
                      active && 'bg-accent [&_.text-muted-foreground]:text-foreground',
                    )}
                  >
                    <span className="flex items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                        <Bot className="size-3.5 shrink-0" aria-hidden="true" />
                        <span className="truncate">{r.agentName}</span>
                      </span>
                      {URGENT.has(String(r.impact ?? '').toLowerCase()) && (
                        <span className="size-2 shrink-0 rounded-full bg-orange-500" title={`${r.impact} impact`}>
                          <span className="sr-only">{r.impact} impact</span>
                        </span>
                      )}
                    </span>
                    <span className="line-clamp-2 font-medium">{r.summary}</span>
                    {timeLeft(r.expiresAt, now) && (
                      <span className="text-xs text-muted-foreground tabular-nums">{timeLeft(r.expiresAt, now)}</span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="p-4">
            {current && (
              <ApprovalRequest
                key={current.id}
                request={current}
                onApprove={onApprove}
                onDeny={onDeny}
                className="max-w-none border-0 py-2 shadow-none ring-0"
              />
            )}
          </div>
        </div>
      )}
    </section>
  );
}
