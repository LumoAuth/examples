'use client';

import * as React from 'react';
import { Bot, Check, Clock, ShieldAlert, UserRound, X } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';

export type ApprovalImpact = 'low' | 'medium' | 'high' | 'critical';
export type ApprovalState = 'pending' | 'approved' | 'denied' | 'expired';

/** One request of an agent that waits for a person. */
export interface ApprovalRequestData {
  id: string;
  agentName: string;
  agentId?: string;
  /** The person that the agent acts for, when there is one. */
  onBehalfOf?: string | null;
  /** The action in plain words. */
  summary: string;
  /** The reason that the agent gave. */
  justification?: string | null;
  impact?: ApprovalImpact | string | null;
  /** The structured detail of the request: `authorization_details` (RFC 9396). */
  details?: Array<Record<string, unknown>>;
  /** How long the permission lasts after approval, in seconds. */
  ttlSeconds?: number | null;
  /** When the request stops waiting (ISO 8601). */
  expiresAt?: string | null;
  state?: ApprovalState;
  /** Who decided, or the rule that approved the request by itself. */
  decidedBy?: string | null;
  decidedAt?: string | null;
}

/**
 * Maps a row of `GET /jit/pending`, or the payload of the webhook
 * `jit.approval_required`, to the props of the card.
 */
export function fromJitRequest(row: Record<string, any>): ApprovalRequestData {
  // A request carries one authorization_details object; the JIT token carries a list.
  const raw = row.authorization_details;
  const details: Array<Record<string, unknown>> = Array.isArray(raw) ? raw : raw && typeof raw === 'object' ? [raw] : [];
  const first = details[0] as { type?: string; actions?: string[]; identifier?: string } | undefined;
  // The pending list has no summary. Build the same words that the webhook's summary uses.
  const target = [first?.type, first?.identifier].filter(Boolean).join(' ');
  const fallback = first?.actions?.length
    ? `Wants to ${first.actions.join(', ')}${target ? ` on ${target}` : ''}`
    : target
      ? `Wants access to ${target}`
      : 'Permission request';
  return {
    id: String(row.request_id),
    agentName: row.agent_name ?? 'Agent',
    agentId: row.agent_id,
    onBehalfOf: row.on_behalf_of ?? null,
    summary: row.summary ?? fallback,
    justification: row.justification ?? null,
    impact: row.risk_level ?? null,
    details,
    ttlSeconds: row.requested_ttl ?? null,
    expiresAt: row.expires_at ?? null,
    state: 'pending',
  };
}

const IMPACT_STYLE: Record<string, string> = {
  low: 'border-transparent bg-muted text-foreground',
  medium: 'border-transparent bg-amber-500/15 text-amber-800 dark:text-amber-400',
  high: 'border-transparent bg-orange-500/15 text-orange-800 dark:text-orange-400',
  critical: 'border-transparent bg-red-500/15 text-red-700 dark:text-red-400',
};

function duration(seconds: number) {
  if (seconds < 90) return `${seconds} seconds`;
  if (seconds < 5400) return `${Math.round(seconds / 60)} minutes`;
  return `${Math.round(seconds / 3600)} hours`;
}

/**
 * The current time, or null on the server and in the first render. Reading
 * the clock during render breaks prerendering and hydration, so it is read
 * in an effect.
 */
function useNow(active = true) {
  const [now, setNow] = React.useState<number | null>(null);
  React.useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

/** Time that is left until `expiresAt`, updated every second. */
function useRemaining(expiresAt?: string | null) {
  const now = useNow(Boolean(expiresAt));
  if (!expiresAt || now === null) return null;
  const left = Math.max(0, Math.floor((new Date(expiresAt).getTime() - now) / 1000));
  return { left, text: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` };
}

export interface ApprovalRequestProps {
  request: ApprovalRequestData;
  /**
   * Called with the note of the approver. Return a promise to show progress.
   * Throw an Error when the decision was refused: its message appears on the card.
   */
  onApprove?: (id: string, note: string) => void | Promise<void>;
  onDeny?: (id: string, note: string) => void | Promise<void>;
  /** Why this person cannot decide. The buttons are then disabled. */
  disabledReason?: string;
  className?: string;
}

export function ApprovalRequest({ request, onApprove, onDeny, disabledReason, className }: ApprovalRequestProps) {
  const [note, setNote] = React.useState('');
  const [busy, setBusy] = React.useState<'approve' | 'deny' | null>(null);
  const [problem, setProblem] = React.useState<string | null>(null);
  const remaining = useRemaining(request.state === 'pending' || !request.state ? request.expiresAt : null);
  const state: ApprovalState = request.state === 'pending' && remaining?.left === 0 ? 'expired' : request.state ?? 'pending';
  const impact = request.impact ? String(request.impact).toLowerCase() : null;

  const decide = async (kind: 'approve' | 'deny') => {
    setBusy(kind);
    setProblem(null);
    try {
      await (kind === 'approve' ? onApprove : onDeny)?.(request.id, note);
    } catch (error) {
      setProblem(error instanceof Error && error.message ? error.message : 'The decision was not saved. Try again.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card className={cn('w-full max-w-md gap-4', className)}>
      <CardHeader className="gap-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2 text-sm">
            <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted">
              <Bot className="size-4" aria-hidden="true" />
            </span>
            <span className="truncate font-medium">{request.agentName}</span>
          </div>
          {impact && (
            <Badge className={cn('capitalize', IMPACT_STYLE[impact] ?? IMPACT_STYLE.low)}>
              <ShieldAlert aria-hidden="true" />
              {impact} impact
            </Badge>
          )}
        </div>
        <CardTitle className="text-base leading-snug">{request.summary}</CardTitle>
        {request.onBehalfOf && (
          <CardDescription className="flex items-center gap-1.5">
            <UserRound className="size-3.5" aria-hidden="true" />
            Acting for {request.onBehalfOf}
          </CardDescription>
        )}
      </CardHeader>

      <CardContent className="grid grid-cols-1 gap-4">
        {request.justification && (
          <blockquote className="border-l-2 pl-3 text-sm text-muted-foreground">{request.justification}</blockquote>
        )}

        {request.details && request.details.length > 0 && (
          <dl className="grid gap-1.5 rounded-md border bg-muted/40 p-3 text-sm">
            {request.details.flatMap((detail, i) =>
              Object.entries(detail).map(([key, value]) => (
                <div key={`${i}-${key}`} className="grid grid-cols-[7rem_1fr] gap-2">
                  <dt className="text-muted-foreground">{key}</dt>
                  <dd className="min-w-0 font-mono text-xs leading-5 break-words">
                    {Array.isArray(value) ? value.join(', ') : typeof value === 'object' ? JSON.stringify(value) : String(value)}
                  </dd>
                </div>
              )),
            )}
          </dl>
        )}

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {request.ttlSeconds ? <span>Lasts {duration(request.ttlSeconds)} after approval</span> : null}
          {state === 'pending' && remaining && (
            <span className="flex items-center gap-1 tabular-nums">
              <Clock className="size-3.5" aria-hidden="true" />
              Expires in {remaining.text}
            </span>
          )}
        </div>
      </CardContent>

      <Separator />

      {state === 'pending' ? (
        <CardFooter className="grid gap-3">
          {disabledReason ? (
            <p className="text-sm text-muted-foreground">{disabledReason}</p>
          ) : (
            <Textarea
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder="Add a note (optional)"
              aria-label="Note for this decision"
              className="min-h-9"
            />
          )}
          {problem && (
            <p role="alert" className="text-sm text-red-700 dark:text-red-400">{problem}</p>
          )}
          <div className="grid grid-cols-2 gap-2">
            <Button variant="outline" disabled={Boolean(disabledReason) || busy !== null} onClick={() => decide('deny')}>
              <X aria-hidden="true" />
              {busy === 'deny' ? 'Denying…' : 'Deny'}
            </Button>
            <Button disabled={Boolean(disabledReason) || busy !== null} onClick={() => decide('approve')}>
              <Check aria-hidden="true" />
              {busy === 'approve' ? 'Approving…' : 'Approve'}
            </Button>
          </div>
        </CardFooter>
      ) : (
        <CardFooter className="text-sm">
          <span
            className={cn(
              'flex items-center gap-2 font-medium',
              state === 'approved' && 'text-emerald-700 dark:text-emerald-400',
              state === 'denied' && 'text-red-700 dark:text-red-400',
              state === 'expired' && 'text-muted-foreground',
            )}
          >
            {state === 'approved' ? (
              <Check className="size-4" aria-hidden="true" />
            ) : state === 'denied' ? (
              <X className="size-4" aria-hidden="true" />
            ) : (
              <Clock className="size-4" aria-hidden="true" />
            )}
            {state === 'approved' ? 'Approved' : state === 'denied' ? 'Denied' : 'Expired with no decision'}
          </span>
          {request.decidedBy && state !== 'expired' && (
            <span className="ml-2 text-muted-foreground">
              by {request.decidedBy}
              {request.decidedAt && (
                // The server and the browser may format a time differently.
                <time dateTime={request.decidedAt} suppressHydrationWarning>
                  , {new Date(request.decidedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </time>
              )}
            </span>
          )}
        </CardFooter>
      )}
    </Card>
  );
}
