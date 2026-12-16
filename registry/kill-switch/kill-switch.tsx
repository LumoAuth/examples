'use client';

import * as React from 'react';
import { OctagonX, Play, ShieldOff } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

export interface KillSwitchAgent {
  id: string;
  name: string;
  status: 'active' | 'suspended' | 'revoked';
  /** Who suspended the agent, and when (ISO 8601). */
  suspendedBy?: string | null;
  suspendedAt?: string | null;
}

export interface KillSwitchProps {
  agent: KillSwitchAgent;
  /**
   * Suspend the agent. Return a promise to show progress, and throw an Error
   * when the change was refused: its message appears on the card.
   */
  onSuspend?: (id: string) => void | Promise<void>;
  onResume?: (id: string) => void | Promise<void>;
  /** False when the person lacks the permission to suspend agents. */
  canManage?: boolean;
  /** What stops when the agent is suspended. Shown in the confirmation. */
  stops?: string[];
  className?: string;
}

const DEFAULT_STOPS = [
  'Every token that the agent holds stops working, also the ones that are still valid.',
  'Requests that wait for approval are closed.',
  'The agent loses its access to connected accounts.',
];

const STATUS = {
  active: 'border-transparent bg-emerald-500/15 text-emerald-700 dark:text-emerald-400',
  suspended: 'border-transparent bg-amber-500/15 text-amber-800 dark:text-amber-400',
  revoked: 'border-transparent bg-red-500/15 text-red-700 dark:text-red-400',
};

export function KillSwitch({ agent, onSuspend, onResume, canManage = true, stops = DEFAULT_STOPS, className }: KillSwitchProps) {
  const [confirming, setConfirming] = React.useState(false);
  // After a confirmation closes, focus goes back to the button that opened it.
  const [refocus, setRefocus] = React.useState(false);
  const [typed, setTyped] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  const inputId = React.useId();
  const matches = typed.trim() === agent.name;

  const run = async (action?: (id: string) => void | Promise<void>) => {
    setBusy(true);
    setProblem(null);
    try {
      await action?.(agent.id);
      setRefocus(true);
      setConfirming(false);
      setTyped('');
    } catch (error) {
      setProblem(error instanceof Error && error.message ? error.message : 'The status was not changed. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const when = agent.suspendedAt ? new Date(agent.suspendedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : null;

  return (
    <Card className={cn('w-full max-w-md gap-4', className)}>
      <CardHeader>
        <div className="flex items-center justify-between gap-3">
          <CardTitle className="truncate text-base">{agent.name}</CardTitle>
          <Badge className={cn('capitalize', STATUS[agent.status])}>{agent.status}</Badge>
        </div>
        <CardDescription suppressHydrationWarning>
          {agent.status === 'active' && 'The agent is running. Suspend it to stop everything that it does, at once.'}
          {agent.status === 'suspended' &&
            `Suspended${agent.suspendedBy ? ` by ${agent.suspendedBy}` : ''}${when ? ` on ${when}` : ''}. The agent cannot get a token or use one.`}
          {agent.status === 'revoked' && 'Revoked. The agent cannot be resumed. Register a new agent to replace it.'}
        </CardDescription>
      </CardHeader>

      {confirming && agent.status === 'active' && (
        <CardContent className="grid grid-cols-1 gap-3 text-sm">
          <div className="rounded-md border border-red-500/30 bg-red-500/5 p-3">
            <p className="font-medium">Suspending {agent.name} stops this now:</p>
            <ul className="mt-2 grid list-disc gap-1 pl-5 text-muted-foreground">
              {stops.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
          <label htmlFor={inputId} className="grid gap-1.5">
            <span>
              Type <span className="font-medium">{agent.name}</span> to confirm
            </span>
            <Input id={inputId} value={typed} onChange={(event) => setTyped(event.target.value)} autoComplete="off" autoFocus />
          </label>
        </CardContent>
      )}

      {problem && (
        <CardContent>
          <p role="alert" className="text-sm text-red-700 dark:text-red-400">{problem}</p>
        </CardContent>
      )}

      <CardFooter className="flex-wrap gap-2">
        {!canManage ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <ShieldOff className="size-4 shrink-0" aria-hidden="true" />
            You do not have the permission to suspend agents.
          </p>
        ) : agent.status === 'active' && !confirming ? (
          <Button key="open" variant="destructive" autoFocus={refocus} onClick={() => setConfirming(true)}>
            <OctagonX aria-hidden="true" />
            Suspend agent
          </Button>
        ) : agent.status === 'active' ? (
          <>
            <Button key="suspend" variant="destructive" disabled={!matches || busy} onClick={() => run(onSuspend)}>
              <OctagonX aria-hidden="true" />
              {busy ? 'Suspending…' : 'Suspend now'}
            </Button>
            <Button variant="ghost" disabled={busy} onClick={() => { setRefocus(true); setConfirming(false); setTyped(''); setProblem(null); }}>
              Cancel
            </Button>
          </>
        ) : agent.status === 'suspended' ? (
          <Button key="resume" variant="outline" autoFocus={refocus} disabled={busy} onClick={() => run(onResume)}>
            <Play aria-hidden="true" />
            {busy ? 'Resuming…' : 'Resume agent'}
          </Button>
        ) : null}
      </CardFooter>
    </Card>
  );
}
