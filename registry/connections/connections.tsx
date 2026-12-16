'use client';

import * as React from 'react';
import { Bot, Link2, Plug, RefreshCw, Unplug } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export interface ConnectionData {
  id: string;
  name: string;
  /** The key of the service: `github`, `google`, `slack`… */
  provider: string;
  /** The name of the service to show. */
  providerLabel?: string;
  scopes?: string[];
  /** True when the person linked their account for this connection. */
  linked?: boolean;
  /** The linked account, for example a user name at the service. */
  account?: string | null;
  /** True when the service asks the person to give consent again. */
  needsConsent?: boolean;
  /** The agents that may use this connection. */
  agents?: string[];
}

/** Maps a row of `GET /agents/me/connections`, or an item of `agent.listConnections()`, to a connection. */
export function fromAgentConnection(row: Record<string, any>): ConnectionData {
  const label = row.provider_label ?? row.providerLabel;
  return {
    id: String(row.connection_id ?? row.connectionId),
    name: row.name ?? label ?? row.provider,
    provider: row.provider,
    providerLabel: label,
    scopes: Array.isArray(row.scopes) ? row.scopes : [],
  };
}

export interface ConnectionsProps {
  connections: ConnectionData[];
  /** Start the consent of the service for this connection. Throw an Error when it fails: its message appears on the connection. */
  onLink?: (id: string) => void | Promise<void>;
  onUnlink?: (id: string) => void | Promise<void>;
  className?: string;
}

export function Connections({ connections, onLink, onUnlink, className }: ConnectionsProps) {
  const [busy, setBusy] = React.useState<string | null>(null);
  const [problem, setProblem] = React.useState<{ id: string; text: string } | null>(null);
  const run = (id: string, action?: (id: string) => void | Promise<void>) => async () => {
    setBusy(id);
    setProblem(null);
    try {
      await action?.(id);
    } catch (error) {
      setProblem({ id, text: error instanceof Error && error.message ? error.message : 'The change was not saved. Try again.' });
    } finally {
      setBusy(null);
    }
  };

  if (connections.length === 0) {
    return (
      <div className={cn('grid w-full max-w-lg justify-items-center gap-1 rounded-lg border border-dashed p-8 text-center text-sm', className)}>
        <Plug className="size-6 text-muted-foreground" aria-hidden="true" />
        <p className="font-medium">No accounts to connect</p>
        <p className="text-muted-foreground">Your organization has not set up a service that agents can use for you.</p>
      </div>
    );
  }

  return (
    <ul className={cn('grid w-full grid-cols-1 max-w-lg gap-3 text-sm', className)} aria-label="Connected accounts">
      {connections.map((c) => {
        const label = c.providerLabel ?? c.provider;
        return (
          <li key={c.id} className="rounded-lg border bg-card text-card-foreground">
            <div className="flex flex-wrap items-start gap-3 p-3">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted text-xs font-semibold uppercase">
                {label.slice(0, 2)}
              </span>
              <div className="grid min-w-0 flex-1 basis-36 grid-cols-1 gap-0.5">
                <p className="flex flex-wrap items-center gap-2 font-medium">
                  <span className="min-w-0 break-words">{c.name}</span>
                  {c.linked && !c.needsConsent && (
                    <Badge className="border-transparent bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">Connected</Badge>
                  )}
                  {c.needsConsent && (
                    <Badge className="border-transparent bg-amber-500/15 text-amber-800 dark:text-amber-400">Needs your consent again</Badge>
                  )}
                </p>
                <p className="truncate text-muted-foreground">
                  {c.linked && c.account ? `${label} · ${c.account}` : `${label} · not connected`}
                </p>
              </div>
              {c.needsConsent ? (
                <Button size="sm" disabled={busy === c.id} onClick={run(c.id, onLink)}>
                  <RefreshCw aria-hidden="true" />
                  Reconnect<span className="sr-only"> {c.name}</span>
                </Button>
              ) : c.linked ? (
                <Button size="sm" variant="outline" disabled={busy === c.id} onClick={run(c.id, onUnlink)}>
                  <Unplug aria-hidden="true" />
                  Disconnect<span className="sr-only"> {c.name}</span>
                </Button>
              ) : (
                <Button size="sm" disabled={busy === c.id} onClick={run(c.id, onLink)}>
                  <Link2 aria-hidden="true" />
                  Connect<span className="sr-only"> {c.name}</span>
                </Button>
              )}
            </div>
            {problem?.id === c.id && (
              <p role="alert" className="px-3 pb-3 text-red-700 dark:text-red-400">{problem.text}</p>
            )}
            {((c.scopes && c.scopes.length > 0) || (c.agents && c.agents.length > 0)) && (
              <div className="grid gap-2 border-t px-3 py-2">
                {c.scopes && c.scopes.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="mr-1 text-xs text-muted-foreground">Agents will be able to use</span>
                    {c.scopes.map((scope) => (
                      <Badge key={scope} variant="secondary" className="h-auto max-w-full font-mono font-normal break-all whitespace-normal">{scope}</Badge>
                    ))}
                  </div>
                )}
                {c.agents && c.agents.length > 0 && (
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                    <Bot className="size-3.5" aria-hidden="true" />
                    {c.agents.join(', ')}
                  </p>
                )}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
