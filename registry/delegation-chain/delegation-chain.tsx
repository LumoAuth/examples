import * as React from 'react';
import { ArrowDown, Bot, UserRound } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

export interface ChainActor {
  /** The subject of the actor: `agent_` and the agent ID, or a client ID. */
  id: string;
  /** A name to show in place of the ID. */
  label?: string;
  /** The scopes that the token held at this step. */
  scopes?: string[];
}

export interface DelegationChainData {
  /** The person or the service on whose behalf the work is done: the `sub` of the token. */
  subject: { id: string; label?: string };
  /** The actors in the order in which they received the work. The last one made the call. */
  actors: ChainActor[];
}

/**
 * Reads the chain from an access token (RFC 8693). The `act` claim of the
 * token names the caller, and each nested `act` names the actor before it.
 * The signature is NOT checked here: verify the token first.
 */
export function chainFromToken(token: string): DelegationChainData | null {
  try {
    const part = token.split('.')[1];
    const bytes = Uint8Array.from(atob(part.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    const payload = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, any>;
    const actors: ChainActor[] = [];
    for (let act = payload.act; act && typeof act === 'object'; act = act.act) {
      if (typeof act.sub === 'string') actors.unshift({ id: act.sub, label: typeof act.name === 'string' ? act.name : undefined });
    }
    const scopes = typeof payload.scope === 'string' ? payload.scope.split(' ').filter(Boolean) : undefined;
    if (actors.length > 0) actors[actors.length - 1].scopes = scopes;
    return { subject: { id: String(payload.sub ?? '') }, actors };
  } catch {
    return null;
  }
}

export interface DelegationChainProps {
  chain: DelegationChainData;
  /** The largest number of actors that a chain may have. At the limit the last step is marked. */
  maxDepth?: number;
  className?: string;
}

function Step({ icon: Icon, title, id, note, children }: { icon: React.ElementType; title: string; id?: string; note?: string; children?: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-full border bg-card">
        <Icon className="size-4" aria-hidden="true" />
      </span>
      <div className="grid min-w-0 flex-1 gap-1 pb-1">
        <p className="truncate font-medium">{title}</p>
        {id && <p className="truncate font-mono text-xs text-muted-foreground">{id}</p>}
        {note && <p className="text-xs text-muted-foreground">{note}</p>}
        {children}
      </div>
    </li>
  );
}

export function DelegationChain({ chain, maxDepth, className }: DelegationChainProps) {
  const { subject, actors } = chain;
  return (
    <ol className={cn('grid w-full grid-cols-1 max-w-sm gap-1 text-sm', className)} aria-label="Delegation chain">
      <Step
        icon={UserRound}
        title={subject.label ?? subject.id}
        id={subject.label ? subject.id : undefined}
        note={actors.length === 0 ? 'Made the call directly. No agent is involved.' : 'The work is done on behalf of this subject.'}
      />
      {actors.map((actor, index) => {
        const previous = index > 0 ? actors[index - 1].scopes : undefined;
        const dropped = previous && actor.scopes ? previous.filter((s) => !actor.scopes!.includes(s)) : [];
        const last = index === actors.length - 1;
        return (
          <React.Fragment key={`${actor.id}-${index}`}>
            <li aria-hidden="true" className="flex h-5 w-8 items-center justify-center text-muted-foreground">
              <ArrowDown className="size-4" />
            </li>
            <Step
              icon={Bot}
              title={actor.label ?? actor.id}
              id={actor.label ? actor.id : undefined}
              note={last ? 'Made the call.' : 'Handed the work on.'}
            >
              {actor.scopes && actor.scopes.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {actor.scopes.map((scope) => (
                    <Badge key={scope} variant="secondary" className="h-auto max-w-full font-mono font-normal break-all whitespace-normal">{scope}</Badge>
                  ))}
                </div>
              )}
              {dropped.length > 0 && (
                <p className="text-xs text-muted-foreground">
                  Narrower than the step before: without <span className="font-mono">{dropped.join(', ')}</span>.
                </p>
              )}
              {last && maxDepth !== undefined && actors.length >= maxDepth && (
                <p className="text-xs text-amber-800 dark:text-amber-400">The chain is at its largest length. This agent cannot hand the work on.</p>
              )}
            </Step>
          </React.Fragment>
        );
      })}
    </ol>
  );
}
