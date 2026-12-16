'use client';

import * as React from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, Search } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { cn } from '@/lib/utils';

export interface AuditEvent {
  id: string;
  /** When it happened (ISO 8601). */
  time: string;
  /** The type of the event: `user.login`, `agent.suspended`… */
  type: string;
  message?: string | null;
  succeeded: boolean;
  severity?: 'info' | 'notice' | 'warning' | 'error' | string;
  actor?: string | null;
  /** `user`, `agent`, `api_key` or `system`. */
  actorType?: string | null;
  target?: string | null;
  ipAddress?: string | null;
  traceId?: string | null;
}

export interface AuditPage {
  page: number;
  totalPages: number;
  total: number;
}

export interface AuditFilter {
  search: string;
  status: '' | 'success' | 'failure';
  severity: '' | 'info' | 'notice' | 'warning' | 'error';
  page: number;
}

export const EMPTY_FILTER: AuditFilter = { search: '', status: '', severity: '', page: 1 };

/** Maps a row of `GET /admin/audit-logs`. */
export function fromAuditRow(row: Record<string, any>): AuditEvent {
  return {
    id: String(row.id),
    time: row.createdAt,
    type: row.eventType,
    message: row.message ?? null,
    succeeded: row.status !== 'failure',
    severity: row.severity,
    actor: row.actorName ?? row.actorId ?? null,
    actorType: row.actorType ?? null,
    target: row.targetName ?? row.targetId ?? null,
    ipAddress: row.ipAddress ?? null,
    traceId: row.traceId ?? null,
  };
}

/** The query string of `GET /admin/audit-logs` for a filter. */
export function toAuditQuery(filter: AuditFilter, limit = 25): string {
  const query = new URLSearchParams({ page: String(filter.page), limit: String(limit) });
  if (filter.search) query.set('search', filter.search);
  if (filter.status) query.set('status', filter.status);
  if (filter.severity) query.set('severity', filter.severity);
  return query.toString();
}

const SEVERITY: Record<string, string> = {
  warning: 'border-transparent bg-amber-500/15 text-amber-800 dark:text-amber-400',
  error: 'border-transparent bg-red-500/15 text-red-700 dark:text-red-400',
};

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' });

export interface AuditLogTableProps {
  events: AuditEvent[];
  filter: AuditFilter;
  /** Called with the new filter. Load the events again and pass them in `events`. */
  onFilter: (filter: AuditFilter) => void;
  page?: AuditPage;
  loading?: boolean;
  /** Why the events cannot be shown: no permission, or a failed call. */
  problem?: string | null;
  className?: string;
}

export function AuditLogTable({ events, filter, onFilter, page, loading, problem, className }: AuditLogTableProps) {
  const [search, setSearch] = React.useState(filter.search);
  const [open, setOpen] = React.useState<string | null>(null);
  const id = React.useId();
  React.useEffect(() => setSearch(filter.search), [filter.search]);
  const change = (part: Partial<AuditFilter>) => onFilter({ ...filter, page: 1, ...part });
  const filtered = Boolean(filter.search || filter.status || filter.severity);

  return (
    <div className={cn('grid w-full grid-cols-1 gap-3 text-sm', className)}>
      <form
        role="search"
        className="flex flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          change({ search: search.trim() });
        }}
      >
        <div className="relative min-w-0 flex-1 basis-52">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input className="pl-8" type="search" aria-label="Search the audit log" placeholder="Person, agent or event" value={search} onChange={(event) => setSearch(event.target.value)} />
        </div>
        <NativeSelect aria-label="Result" value={filter.status} onChange={(event) => change({ status: event.target.value as AuditFilter['status'] })}>
          <NativeSelectOption value="">Any result</NativeSelectOption>
          <NativeSelectOption value="success">Success</NativeSelectOption>
          <NativeSelectOption value="failure">Failure</NativeSelectOption>
        </NativeSelect>
        <NativeSelect aria-label="Severity" value={filter.severity} onChange={(event) => change({ severity: event.target.value as AuditFilter['severity'] })}>
          <NativeSelectOption value="">Any severity</NativeSelectOption>
          <NativeSelectOption value="info">Info</NativeSelectOption>
          <NativeSelectOption value="notice">Notice</NativeSelectOption>
          <NativeSelectOption value="warning">Warning</NativeSelectOption>
          <NativeSelectOption value="error">Error</NativeSelectOption>
        </NativeSelect>
        <Button type="submit" variant="outline">Search</Button>
      </form>

      {problem ? (
        <p role="alert" className="rounded-lg border border-dashed p-8 text-center text-red-700 dark:text-red-400">{problem}</p>
      ) : events.length === 0 ? (
        <div className="grid justify-items-center gap-2 rounded-lg border border-dashed p-8 text-center" role="status">
          <p className="text-muted-foreground">{loading ? 'Loading events…' : filtered ? 'No event matches these filters.' : 'No events yet.'}</p>
          {filtered && !loading && <Button size="sm" variant="outline" onClick={() => onFilter(EMPTY_FILTER)}>Clear the filters</Button>}
        </div>
      ) : (
        <div className={cn('rounded-lg border', loading && 'opacity-80')} aria-busy={loading || undefined}>
          <Table aria-label="Audit log">
            <TableHeader>
              <TableRow>
                <TableHead>Event</TableHead>
                <TableHead>Who</TableHead>
                <TableHead>Time</TableHead>
                <TableHead>Result</TableHead>
                <TableHead><span className="sr-only">Details</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {events.map((e) => {
                const shown = open === e.id;
                return (
                  <React.Fragment key={e.id}>
                    <TableRow>
                      <TableCell className="max-w-64 whitespace-normal">
                        <span className="block font-mono text-xs break-all">{e.type}</span>
                        {e.message && <span className="block text-muted-foreground">{e.message}</span>}
                      </TableCell>
                      <TableCell>
                        <span className="block">{e.actor ?? 'System'}</span>
                        {e.actorType && <span className="block text-xs text-muted-foreground">{e.actorType.replace('_', ' ')}</span>}
                      </TableCell>
                      <TableCell className="min-w-28 text-muted-foreground whitespace-normal" suppressHydrationWarning>{when(e.time)}</TableCell>
                      <TableCell>
                        <Badge
                          variant="secondary"
                          className={e.succeeded ? SEVERITY[e.severity ?? ''] : SEVERITY.error}
                        >
                          {e.succeeded ? 'Success' : 'Failure'}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          size="icon"
                          variant="ghost"
                          aria-expanded={shown}
                          aria-controls={shown ? `${id}-${e.id}` : undefined}
                          aria-label={`Details of ${e.type}`}
                          onClick={() => setOpen(shown ? null : e.id)}
                        >
                          <ChevronDown className={cn('transition-transform', shown && 'rotate-180')} aria-hidden="true" />
                        </Button>
                      </TableCell>
                    </TableRow>
                    {shown && (
                      <TableRow id={`${id}-${e.id}`}>
                        <TableCell colSpan={5} className="bg-muted/50 whitespace-normal">
                          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
                            {([['Target', e.target], ['Severity', e.severity], ['Network', e.ipAddress], ['Trace', e.traceId], ['Event ID', e.id]] as const)
                              .filter(([, value]) => value)
                              .map(([name, value]) => (
                                <React.Fragment key={name}>
                                  <dt className="text-muted-foreground">{name}</dt>
                                  <dd className="font-mono text-xs leading-5 break-all">{value}</dd>
                                </React.Fragment>
                              ))}
                          </dl>
                        </TableCell>
                      </TableRow>
                    )}
                  </React.Fragment>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      {page && page.totalPages > 1 && !problem && (
        <nav className="flex items-center justify-between gap-2" aria-label="Pages of the audit log">
          <p className="text-muted-foreground" role="status">Page {page.page} of {page.totalPages}, {page.total} events</p>
          <div className="flex gap-1">
            <Button size="sm" variant="outline" disabled={loading || page.page <= 1} onClick={() => onFilter({ ...filter, page: page.page - 1 })}>
              <ChevronLeft aria-hidden="true" />
              Newer
            </Button>
            <Button size="sm" variant="outline" disabled={loading || page.page >= page.totalPages} onClick={() => onFilter({ ...filter, page: page.page + 1 })}>
              Older
              <ChevronRight aria-hidden="true" />
            </Button>
          </div>
        </nav>
      )}
    </div>
  );
}
