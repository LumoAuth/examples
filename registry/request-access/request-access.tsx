'use client';

import * as React from 'react';
import { Check, Clock, LockKeyhole, X } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';

export interface MissingAccess {
  /** What is missing: permissions (`invoices.refund`) or scopes (`invoices:refund`). */
  missing: string[];
  kind?: 'permission' | 'scope' | 'capability';
  /** What the caller has now. */
  granted?: string[];
}

/**
 * Maps a 403 answer of LumoAuth. The answer names the permissions or the
 * scopes that the call needs.
 */
export function fromForbidden(body: Record<string, any>): MissingAccess {
  const details = body.details ?? {};
  const granted: string[] = Array.isArray(details.granted_scopes) ? details.granted_scopes : [];
  if (Array.isArray(details.required_scopes)) {
    return { kind: 'scope', missing: details.required_scopes.filter((s: string) => !granted.includes(s)), granted };
  }
  return { kind: 'permission', missing: Array.isArray(details.required_permissions) ? details.required_permissions : [] };
}

/** Maps a refused answer of the Ask API (`agent.ask()`). */
export function fromRefusedAsk(answer: Record<string, any>): MissingAccess {
  return { kind: 'capability', missing: [String(answer.action ?? answer.scope ?? '')].filter(Boolean) };
}

/** Maps `status` of a just-in-time request to the state of the card. */
export function fromJitStatus(status: string | undefined): RequestAccessState {
  return status === 'approved' || status === 'used' ? 'granted'
    : status === 'denied' ? 'denied'
    : status === 'expired' || status === 'revoked' ? 'expired'
    : 'waiting';
}

export type RequestAccessState = 'missing' | 'waiting' | 'granted' | 'denied' | 'expired';

export interface RequestAccessProps {
  /** What could not be done: "Refund invoice INV-2093". */
  action: string;
  access: MissingAccess;
  /** The name of the agent. Leave it out when the signed-in person lacks the permission. */
  agentName?: string;
  state?: RequestAccessState;
  /** What the approver wrote. */
  message?: string | null;
  /** How long the permission lasts after approval, in seconds. */
  ttlSeconds?: number | null;
  /** Ask for the permission. Leave it out when nobody can be asked from here. */
  onRequest?: (justification: string) => void | Promise<void>;
  /** Who can give the permission, when nobody can be asked from here: a link to your own form, or a name. */
  contact?: React.ReactNode;
  /** Do the action again, after the permission was granted. */
  onRetry?: () => void;
  className?: string;
}

const PLURAL = { permission: 'permissions', scope: 'scopes', capability: 'capabilities' };

const minutes = (seconds: number) => (seconds < 120 ? `${seconds} seconds` : `${Math.round(seconds / 60)} minutes`);

export function RequestAccess({
  action, access, agentName, state = 'missing', message, ttlSeconds, onRequest, contact, onRetry, className,
}: RequestAccessProps) {
  const [reason, setReason] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  const id = React.useId();
  const who = agentName ?? 'You';
  const word = access.kind ?? 'permission';

  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setProblem(null);
    try {
      await onRequest?.(reason.trim());
    } catch (error) {
      setProblem(error instanceof Error && error.message ? error.message : 'The request was not sent. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const head = {
    missing: { Icon: LockKeyhole, title: agentName ? `${who} cannot do this` : 'You cannot do this', style: 'text-muted-foreground' },
    waiting: { Icon: Clock, title: 'Waiting for a decision', style: 'text-amber-800 dark:text-amber-400' },
    granted: { Icon: Check, title: 'The permission was granted', style: 'text-emerald-700 dark:text-emerald-400' },
    denied: { Icon: X, title: 'The request was denied', style: 'text-red-700 dark:text-red-400' },
    expired: { Icon: Clock, title: 'Nobody decided in time', style: 'text-muted-foreground' },
  }[state];
  const canAsk = Boolean(onRequest) && (state === 'missing' || state === 'expired');

  return (
    <Card className={cn('w-full max-w-md', className)}>
      <CardHeader role={state === 'missing' ? undefined : 'status'}>
        <CardTitle className="flex items-center gap-2 text-base">
          <head.Icon className={cn('size-5 shrink-0', head.style)} aria-hidden="true" />
          {head.title}
        </CardTitle>
        <CardDescription>{action}</CardDescription>
      </CardHeader>

      <CardContent className="grid grid-cols-1 gap-3 text-sm">
        {access.missing.length > 0 && (
          <div className="grid gap-1.5">
            <p className="text-muted-foreground">
              {state === 'granted' ? `${who} can use` : `Missing ${access.missing.length === 1 ? word : PLURAL[word]}`}
            </p>
            <ul className="flex flex-wrap gap-1" aria-label={state === 'granted' ? 'Granted' : 'Missing'}>
              {access.missing.map((name) => (
                <li key={name}><Badge variant="secondary" className="h-auto max-w-full font-mono font-normal break-all whitespace-normal">{name}</Badge></li>
              ))}
            </ul>
          </div>
        )}
        {state === 'granted' && ttlSeconds != null && <p>The permission ends by itself after {minutes(ttlSeconds)}.</p>}
        {state === 'waiting' && <p className="text-muted-foreground">An approver got the request. This page changes when they decide.</p>}
        {message && (state === 'granted' || state === 'denied') && (
          <p className="rounded-md bg-muted/50 p-3"><span className="text-muted-foreground">The approver wrote: </span>{message}</p>
        )}

        {canAsk && (
          <form className="grid gap-2" onSubmit={send}>
            <label htmlFor={id}>Why does {agentName ?? 'this action'} need it?</label>
            <Textarea id={id} rows={2} required maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} />
            <Button type="submit" size="sm" className="justify-self-end" disabled={busy || !reason.trim()}>
              {busy ? 'Sending…' : state === 'expired' ? 'Ask again' : 'Request access'}
            </Button>
          </form>
        )}
        {!canAsk && state === 'missing' && (
          <p className="text-muted-foreground">{contact ?? 'Ask an administrator of your organization for a role that has this permission.'}</p>
        )}
        {problem && <p role="alert" className="text-red-700 dark:text-red-400">{problem}</p>}
      </CardContent>

      {state === 'granted' && onRetry && (
        <CardFooter className="justify-end"><Button size="sm" onClick={onRetry}>Try again</Button></CardFooter>
      )}
    </Card>
  );
}
