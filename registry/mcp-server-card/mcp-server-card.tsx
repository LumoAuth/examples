'use client';

import * as React from 'react';
import { KeyRound, Loader2, Plug, ServerCog, ShieldCheck, Unplug } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';

export type McpConnectionState = 'disconnected' | 'connecting' | 'connected' | 'needs_scope';

export interface McpServerData {
  name: string;
  /** The address that clients connect to. A token for it works at no other address. */
  resource: string;
  /** The authorization servers that the server trusts. */
  authorizationServers?: string[];
  scopes?: string[];
  /** True when the server accepts only tokens that are bound to a key (DPoP). */
  dpopRequired?: boolean;
}

/**
 * Maps the protected resource metadata of an MCP server (RFC 9728), the
 * document at `/.well-known/oauth-protected-resource`.
 */
export function fromProtectedResourceMetadata(doc: Record<string, any>): McpServerData {
  return {
    name: doc.resource_name ?? new URL(doc.resource).hostname,
    resource: doc.resource,
    authorizationServers: Array.isArray(doc.authorization_servers) ? doc.authorization_servers : [],
    scopes: Array.isArray(doc.scopes_supported) ? doc.scopes_supported : [],
    dpopRequired: doc.dpop_bound_access_tokens_required === true,
  };
}

export interface McpServerCardProps {
  server: McpServerData;
  state: McpConnectionState;
  /** The scopes that this client holds now. They are marked in the list. */
  grantedScopes?: string[];
  /** The scopes that the server asked for with an `insufficient_scope` challenge. */
  missingScopes?: string[];
  /** Start the authorization flow. With `missingScopes`, ask for those. */
  onConnect?: () => void;
  onDisconnect?: () => void;
  className?: string;
}

export function McpServerCard({ server, state, grantedScopes = [], missingScopes = [], onConnect, onDisconnect, className }: McpServerCardProps) {
  const host = (url: string) => {
    try {
      return new URL(url).host;
    } catch {
      return url;
    }
  };

  return (
    <Card className={cn('w-full max-w-md gap-4', className)}>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted">
              <ServerCog className="size-4" aria-hidden="true" />
            </span>
            <div className="grid min-w-0 gap-0.5">
              <CardTitle className="truncate text-base">{server.name}</CardTitle>
              <CardDescription className="font-mono text-xs break-all">{server.resource}</CardDescription>
            </div>
          </div>
          {state === 'connected' && <Badge className="border-transparent bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">Connected</Badge>}
          {state === 'needs_scope' && <Badge className="border-transparent bg-amber-500/15 text-amber-800 dark:text-amber-400">More access needed</Badge>}
        </div>
      </CardHeader>

      <CardContent className="grid grid-cols-1 gap-3 text-sm">
        {server.authorizationServers && server.authorizationServers.length > 0 && (
          <p className="flex items-center gap-2 text-muted-foreground">
            <ShieldCheck className="size-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0 truncate">
              Sign-in through <span className="font-medium text-foreground">{server.authorizationServers.map(host).join(', ')}</span>
            </span>
          </p>
        )}
        {server.dpopRequired && (
          <p className="flex items-center gap-2 text-muted-foreground">
            <KeyRound className="size-4 shrink-0" aria-hidden="true" />
            Accepts only tokens that are bound to a key of the client
          </p>
        )}
        {server.scopes && server.scopes.length > 0 && (
          <div className="grid gap-1.5">
            <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Scopes</p>
            <div className="flex flex-wrap gap-1">
              {server.scopes.map((scope) => {
                const missing = missingScopes.includes(scope);
                const granted = grantedScopes.includes(scope);
                return (
                  <Badge
                    key={scope}
                    variant={granted ? 'secondary' : 'outline'}
                    className={cn('font-mono font-normal', missing && 'border-amber-500/60 text-amber-800 dark:text-amber-400', !granted && !missing && 'text-muted-foreground')}
                  >
                    {scope}
                  </Badge>
                );
              })}
            </div>
            {state === 'needs_scope' && missingScopes.length > 0 && (
              <p className="text-amber-800 dark:text-amber-400">
                The tool that you called needs {missingScopes.length === 1 ? 'one more scope' : 'more scopes'}: {missingScopes.join(', ')}.
              </p>
            )}
          </div>
        )}
      </CardContent>

      <CardFooter className="gap-2">
        {state === 'disconnected' && (
          <Button onClick={onConnect}>
            <Plug aria-hidden="true" />
            Connect
          </Button>
        )}
        {state === 'connecting' && (
          <Button disabled>
            <Loader2 className="animate-spin" aria-hidden="true" />
            Waiting for sign-in…
          </Button>
        )}
        {state === 'needs_scope' && (
          <Button onClick={onConnect}>
            <Plug aria-hidden="true" />
            Give access
          </Button>
        )}
        {(state === 'connected' || state === 'needs_scope') && (
          <Button variant="outline" onClick={onDisconnect}>
            <Unplug aria-hidden="true" />
            Disconnect
          </Button>
        )}
      </CardFooter>
    </Card>
  );
}
