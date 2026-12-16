import * as React from 'react';
import { Bot, CircleHelp, Fingerprint, KeyRound, Server, UserRound } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';

/** The identity types of the LumoAuth agent registry. */
export type AgentIdentityType = 'workload' | 'aauth' | 'private_key_jwt' | 'client_secret' | 'api_key' | 'custom';
export type AgentStatus = 'active' | 'inactive' | 'suspended' | 'revoked';

export interface AgentIdentityData {
  name: string;
  /** The agent ID, for example `agt_256c6f00137973d2`. */
  id?: string;
  identityType?: AgentIdentityType;
  status?: AgentStatus;
  /** The person that the agent acts for now, when there is one. */
  onBehalfOf?: string | null;
  /** False for an agent that is not in the registry of your organization. */
  registered?: boolean;
  capabilities?: string[];
}

/**
 * Maps an agent of the Admin API (`GET /admin/agents/{agentId}`). The answer
 * does not say for whom the agent works now: set `onBehalfOf` yourself, from
 * the token of the request or from your own data.
 */
export function fromAdminAgent(agent: Record<string, any>): AgentIdentityData {
  return {
    name: agent.name,
    id: agent.agentId,
    identityType: agent.identityType,
    status: agent.status,
    capabilities: Array.isArray(agent.capabilities) ? agent.capabilities : undefined,
  };
}

/**
 * Maps the claims of a VERIFIED access token of an agent, so that your API can
 * name its caller. A delegated token carries the agent in `act`, and the
 * person in `sub`.
 */
export function fromTokenClaims(claims: Record<string, any>): AgentIdentityData {
  const actor = claims.act && typeof claims.act === 'object' ? claims.act : null;
  const subject = String(actor?.sub ?? claims.sub ?? '');
  return {
    name: actor?.name ?? claims.name ?? subject,
    id: subject.replace(/^agent_/, ''),
    onBehalfOf: actor ? String(claims.email ?? claims.sub) : null,
    capabilities: typeof claims.scope === 'string' ? claims.scope.split(' ').filter(Boolean) : undefined,
  };
}

const IDENTITY: Record<AgentIdentityType, { icon: React.ElementType; label: string; text: string }> = {
  workload: { icon: Server, label: 'Workload', text: 'Proves where it runs. Holds no secret.' },
  aauth: { icon: Fingerprint, label: 'AAuth key', text: 'Signs each request with its own key.' },
  private_key_jwt: { icon: KeyRound, label: 'Private key', text: 'Signs in with a key, not a secret.' },
  client_secret: { icon: KeyRound, label: 'Client secret', text: 'Signs in with a client ID and a secret.' },
  api_key: { icon: KeyRound, label: 'API key', text: 'Signs in with an API key.' },
  custom: { icon: CircleHelp, label: 'Custom', text: 'Uses a custom way to prove its identity.' },
};

const STATUS: Record<AgentStatus, string> = {
  active: 'border-transparent bg-emerald-500/15 text-emerald-700 dark:text-emerald-400',
  inactive: 'border-transparent bg-muted text-foreground',
  suspended: 'border-transparent bg-amber-500/15 text-amber-800 dark:text-amber-400',
  revoked: 'border-transparent bg-red-500/15 text-red-700 dark:text-red-400',
};

/** A mark for an agent in a line of text: a feed, a comment, a table cell. */
export function AgentBadge({ agent, className }: { agent: AgentIdentityData; className?: string }) {
  const off = agent.status === 'suspended' || agent.status === 'revoked' || agent.registered === false;
  return (
    <span
      className={cn(
        'inline-flex max-w-full items-center gap-1.5 rounded-md border bg-muted/50 px-1.5 py-0.5 align-middle text-xs font-medium',
        off && 'text-muted-foreground line-through decoration-muted-foreground/60',
        className,
      )}
      title={agent.onBehalfOf ? `${agent.name}, acting for ${agent.onBehalfOf}` : `${agent.name}, an AI agent`}
    >
      <Bot className="size-3.5 shrink-0" aria-hidden="true" />
      <span className="truncate">{agent.name}</span>
      <span className="sr-only">(AI agent)</span>
      {agent.onBehalfOf && (
        <span className="flex min-w-0 items-center gap-1 border-l pl-1.5 font-normal text-muted-foreground no-underline">
          <UserRound className="size-3 shrink-0" aria-hidden="true" />
          <span className="truncate">{agent.onBehalfOf}</span>
        </span>
      )}
    </span>
  );
}

export function AgentIdentityCard({ agent, className }: { agent: AgentIdentityData; className?: string }) {
  const identity = agent.identityType ? IDENTITY[agent.identityType] : null;
  const IdentityIcon = identity?.icon ?? CircleHelp;
  const status = agent.registered === false ? null : agent.status ?? 'active';

  return (
    <Card className={cn('w-full max-w-sm gap-4', className)}>
      <CardHeader>
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted">
              <Bot className="size-5" aria-hidden="true" />
            </span>
            <div className="grid min-w-0 gap-0.5">
              <CardTitle className="truncate text-base">{agent.name}</CardTitle>
              {agent.id && <CardDescription className="truncate font-mono text-xs">{agent.id}</CardDescription>}
            </div>
          </div>
          {status ? (
            <Badge className={cn('capitalize', STATUS[status])}>{status}</Badge>
          ) : (
            <Badge variant="outline">Not registered</Badge>
          )}
        </div>
      </CardHeader>
      <CardContent className="grid grid-cols-1 gap-3 text-sm">
        {agent.registered === false ? (
          <p className="text-muted-foreground">
            This agent is not in the registry of your organization. Treat what it did as the action of an unknown caller.
          </p>
        ) : (
          <>
            {identity && (
              <div className="flex gap-2.5">
                <IdentityIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <div>
                  <p className="font-medium">{identity.label}</p>
                  <p className="text-muted-foreground">{identity.text}</p>
                </div>
              </div>
            )}
            <div className="flex gap-2.5">
              <UserRound className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <div className="min-w-0">
                <p className="font-medium">{agent.onBehalfOf ? 'Acts for a person' : 'Acts for itself'}</p>
                <p className="truncate text-muted-foreground">{agent.onBehalfOf ?? 'No person is behind its actions.'}</p>
              </div>
            </div>
            {agent.capabilities && agent.capabilities.length > 0 && (
              <div className="flex flex-wrap gap-1 border-t pt-3">
                {agent.capabilities.map((capability) => (
                  <Badge key={capability} variant="secondary" className="h-auto max-w-full font-mono font-normal break-all whitespace-normal">{capability}</Badge>
                ))}
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
