'use client';

import * as React from 'react';
import { ChevronDown, RotateCw } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export interface WebhookAttempt {
  at: string;
  statusCode?: number | null;
  error?: string | null;
}

export interface WebhookDelivery {
  /** The delivery ID. The detail and the replay use it, not the `id` of the row. */
  id: string;
  event: string;
  /** `failed` is tried again at `nextAttemptAt`. `dead` is not tried again. */
  status: 'pending' | 'success' | 'failed' | 'dead';
  attempts: number;
  statusCode?: number | null;
  error?: string | null;
  createdAt: string;
  nextAttemptAt?: string | null;
}

export interface WebhookDeliveryDetail {
  payload: unknown;
  attempts: WebhookAttempt[];
  responseBody?: string | null;
}

/** Maps a row of `GET /admin/webhooks/{webhookId}/deliveries`. */
export function fromDelivery(row: Record<string, any>): WebhookDelivery {
  return {
    id: String(row.delivery_id),
    event: row.event_name,
    status: row.status === 'dead_lettered' ? 'dead' : row.status,
    attempts: Number(row.attempt_count ?? 0),
    statusCode: row.last_status_code ?? null,
    error: row.last_error ?? null,
    createdAt: row.created_at,
    nextAttemptAt: row.next_attempt_at ?? null,
  };
}

/** Maps `data` of `GET /admin/webhooks/{webhookId}/deliveries/{deliveryId}`. */
export function fromDeliveryDetail(data: Record<string, any>): WebhookDeliveryDetail {
  return {
    payload: data.payload,
    attempts: (data.attempts ?? []).map((a: Record<string, any>) => ({ at: a.at, statusCode: a.status_code ?? null, error: a.error ?? null })),
    responseBody: data.last_response_body || null,
  };
}

const STATUS = {
  pending: { text: 'Waiting', style: 'border-transparent bg-muted text-foreground' },
  success: { text: 'Delivered', style: 'border-transparent bg-emerald-500/15 text-emerald-700 dark:text-emerald-400' },
  failed: { text: 'Failed, will retry', style: 'border-transparent bg-amber-500/15 text-amber-800 dark:text-amber-400' },
  dead: { text: 'Gave up', style: 'border-transparent bg-red-500/15 text-red-700 dark:text-red-400' },
} as const;

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' });

export interface WebhookDeliveriesProps {
  deliveries: WebhookDelivery[];
  /** Load the payload and the attempts of one delivery, when the person opens it. */
  loadDetail?: (id: string) => Promise<WebhookDeliveryDetail>;
  /** Send the event again. LumoAuth makes a new delivery with a new ID. */
  onReplay?: (id: string) => void | Promise<void>;
  className?: string;
}

export function WebhookDeliveries({ deliveries, loadDetail, onReplay, className }: WebhookDeliveriesProps) {
  const [open, setOpen] = React.useState<string | null>(null);
  const [details, setDetails] = React.useState<Record<string, WebhookDeliveryDetail>>({});
  const [busy, setBusy] = React.useState<string | null>(null);
  const [note, setNote] = React.useState<{ id: string; text: string; bad: boolean } | null>(null);
  const prefix = React.useId();

  const fail = (id: string, error: unknown) =>
    setNote({ id, bad: true, text: error instanceof Error && error.message ? error.message : 'That did not work. Try again.' });

  const toggle = async (id: string) => {
    if (open === id) return setOpen(null);
    setOpen(id);
    setNote(null);
    if (!loadDetail || details[id]) return;
    try {
      const detail = await loadDetail(id);
      setDetails((all) => ({ ...all, [id]: detail }));
    } catch (error) {
      fail(id, error);
    }
  };

  const replay = async (id: string) => {
    setBusy(id);
    setNote(null);
    try {
      await onReplay?.(id);
      setNote({ id, bad: false, text: 'The event was sent again as a new delivery.' });
    } catch (error) {
      fail(id, error);
    } finally {
      setBusy(null);
    }
  };

  if (deliveries.length === 0) {
    return (
      <div className={cn('grid w-full max-w-2xl justify-items-center gap-1 rounded-lg border border-dashed p-8 text-center text-sm', className)}>
        <p className="font-medium">No deliveries yet</p>
        <p className="text-muted-foreground">A delivery appears here when an event of this webhook happens.</p>
      </div>
    );
  }

  return (
    <ul className={cn('w-full max-w-2xl divide-y rounded-lg border text-sm', className)} aria-label="Webhook deliveries">
      {deliveries.map((d) => {
        const shown = open === d.id;
        const status = STATUS[d.status] ?? STATUS.pending;
        const detail = details[d.id];
        return (
          <li key={d.id}>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 p-3">
              <div className="grid min-w-0 flex-1 basis-48 gap-0.5">
                <p className="font-mono text-xs break-all">{d.event}</p>
                <p className="text-xs text-muted-foreground" suppressHydrationWarning>
                  {[when(d.createdAt), d.statusCode != null ? `HTTP ${d.statusCode}` : d.error, d.attempts > 1 && `${d.attempts} attempts`].filter(Boolean).join(' · ')}
                </p>
              </div>
              <Badge variant="secondary" className={status.style}>{status.text}</Badge>
              <div className="flex items-center gap-1">
                {onReplay && d.status !== 'pending' && (
                  <Button size="sm" variant="ghost" disabled={busy === d.id} onClick={() => void replay(d.id)}>
                    <RotateCw aria-hidden="true" />
                    Send again<span className="sr-only">: {d.event}</span>
                  </Button>
                )}
                {loadDetail && (
                  <Button size="icon" variant="ghost" aria-expanded={shown} aria-controls={shown ? `${prefix}-${d.id}` : undefined} aria-label={`Details of ${d.event}`} onClick={() => void toggle(d.id)}>
                    <ChevronDown className={cn('transition-transform', shown && 'rotate-180')} aria-hidden="true" />
                  </Button>
                )}
              </div>
              {note?.id === d.id && (
                <p role={note.bad ? 'alert' : 'status'} className={cn('basis-full', note.bad ? 'text-red-700 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400')}>
                  {note.text}
                </p>
              )}
            </div>
            {shown && (
              <div id={`${prefix}-${d.id}`} className="grid gap-3 border-t bg-muted/50 p-3">
                {detail ? (
                  <>
                    <ol className="grid gap-1" aria-label="Attempts">
                      {detail.attempts.map((a, i) => (
                        <li key={`${a.at}-${i}`} className="flex flex-wrap gap-x-3" suppressHydrationWarning>
                          <span className="text-muted-foreground">{when(a.at)}</span>
                          <span>{a.statusCode != null ? `HTTP ${a.statusCode}` : (a.error ?? 'No answer')}</span>
                        </li>
                      ))}
                      {d.status === 'failed' && d.nextAttemptAt && (
                        <li className="text-muted-foreground" suppressHydrationWarning>Next attempt: {when(d.nextAttemptAt)}</li>
                      )}
                    </ol>
                    {detail.responseBody && (
                      <div className="grid gap-1">
                        <p className="text-muted-foreground">The answer of your server</p>
                        <pre tabIndex={0} aria-label="Answer" className="max-h-32 overflow-auto rounded-md border bg-background p-2 font-mono text-xs">{detail.responseBody}</pre>
                      </div>
                    )}
                    <div className="grid gap-1">
                      <p className="text-muted-foreground">Payload</p>
                      <pre tabIndex={0} aria-label="Payload" className="max-h-64 overflow-auto rounded-md border bg-background p-2 font-mono text-xs">{JSON.stringify(detail.payload, null, 2)}</pre>
                    </div>
                  </>
                ) : (
                  !note && <p role="status" className="text-muted-foreground">Loading…</p>
                )}
                <p className="font-mono text-xs break-all text-muted-foreground">{d.id}</p>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
