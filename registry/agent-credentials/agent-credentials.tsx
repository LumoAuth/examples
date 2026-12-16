'use client';

import * as React from 'react';
import { Check, Copy, KeyRound, TriangleAlert } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

export interface AgentCredentialsData {
  agentId: string;
  name: string;
  /** How the agent proves who it is. Only these two have a secret. */
  kind: 'client_secret' | 'api_key';
  /** When the current credential was issued (ISO 8601). */
  rotatedAt?: string | null;
  /** When the API key stops working (ISO 8601). */
  expiresAt?: string | null;
}

export interface IssuedSecret {
  /** The secret. LumoAuth shows it once and cannot show it again. */
  value: string;
  expiresAt?: string | null;
}

/** Maps an agent of `GET /admin/agents/{agentId}`. Null when the agent has no secret. */
export function fromAgent(agent: Record<string, any>): AgentCredentialsData | null {
  if (agent.identityType !== 'client_secret' && agent.identityType !== 'api_key') return null;
  return {
    agentId: agent.agentId,
    name: agent.name,
    kind: agent.identityType,
    rotatedAt: agent.credentialsRotatedAt ?? null,
    expiresAt: agent.identityType === 'api_key' ? (agent.apiKeyExpiresAt ?? null) : null,
  };
}

/** Maps `data` of `POST /admin/agents/{agentId}/rotate-credentials`. */
export function fromRotation(data: Record<string, any>): IssuedSecret {
  return { value: data.clientSecret ?? data.apiKey, expiresAt: data.apiKeyExpiresAt ?? null };
}

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' });

export interface AgentCredentialsProps {
  credentials: AgentCredentialsData;
  /** Replace the secret and give back the new one. Throw an Error when it fails: its message appears on the card. */
  onRotate?: () => Promise<IssuedSecret>;
  className?: string;
}

/**
 * The new secret stays in the state of this component only. It is gone when
 * the person presses Done or leaves the page.
 */
export function AgentCredentials({ credentials, onRotate, className }: AgentCredentialsProps) {
  const [step, setStep] = React.useState<'idle' | 'confirm' | 'busy'>('idle');
  // After a confirmation closes, focus goes back to the button that opened it.
  const [refocus, setRefocus] = React.useState(false);
  const [secret, setSecret] = React.useState<IssuedSecret | null>(null);
  const [copied, setCopied] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  const field = React.useRef<HTMLInputElement>(null);
  const id = React.useId();
  const noun = credentials.kind === 'api_key' ? 'API key' : 'client secret';
  const expiresAt = secret ? secret.expiresAt : credentials.expiresAt;

  const rotate = async () => {
    if (!onRotate) return;
    setStep('busy');
    setProblem(null);
    try {
      setSecret(await onRotate());
      setCopied(false);
    } catch (error) {
      setProblem(error instanceof Error && error.message ? error.message : `The ${noun} was not replaced. Try again.`);
    } finally {
      setStep('idle');
    }
  };

  const copy = async () => {
    if (!secret) return;
    try {
      await navigator.clipboard.writeText(secret.value);
      setCopied(true);
    } catch {
      // No permission for the clipboard: select the text, so the person can copy it.
      field.current?.select();
    }
  };

  return (
    <Card className={cn('w-full max-w-lg', className)}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <KeyRound className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
          {credentials.name}
        </CardTitle>
        <CardDescription className="font-mono text-xs break-all">{credentials.agentId}</CardDescription>
      </CardHeader>

      <CardContent className="grid grid-cols-1 gap-3 text-sm">
        {secret ? (
          <div className="grid gap-2" role="group" aria-label={`New ${noun}`}>
            <label htmlFor={id} className="font-medium">New {noun}</label>
            <div className="flex gap-2">
              <Input id={id} ref={field} readOnly value={secret.value} className="font-mono text-xs" onFocus={(event) => event.target.select()} autoComplete="off" spellCheck={false} />
              <Button variant="outline" onClick={copy}>
                {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                {copied ? 'Copied' : 'Copy'}
              </Button>
            </div>
            <p role="status" className="flex items-start gap-2 text-amber-800 dark:text-amber-400">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              Copy it now and put it in the secret store of the agent. Nobody can see it again.
            </p>
          </div>
        ) : step === 'idle' ? (
          <p className="text-muted-foreground" suppressHydrationWarning>
            {credentials.rotatedAt ? `The ${noun} was issued on ${day(credentials.rotatedAt)}.` : `The agent signs in with ${noun === 'API key' ? 'an' : 'a'} ${noun}.`}
          </p>
        ) : (
          <p role="alert">The old {noun} stops working at once. Until the agent has the new one, it cannot get a token.</p>
        )}
        {expiresAt && <p className="text-muted-foreground" suppressHydrationWarning>The {noun} expires on {day(expiresAt)}.</p>}
        {problem && <p role="alert" className="text-red-700 dark:text-red-400">{problem}</p>}
      </CardContent>

      <CardFooter className="justify-end gap-2">
        {secret ? (
          <Button size="sm" onClick={() => setSecret(null)}>Done, I saved it</Button>
        ) : step === 'idle' ? (
          <Button size="sm" variant="outline" disabled={!onRotate} autoFocus={refocus} onClick={() => setStep('confirm')}>Replace the {noun}</Button>
        ) : (
          <>
            <Button size="sm" variant="ghost" autoFocus disabled={step === 'busy'} onClick={() => { setRefocus(true); setStep('idle'); }}>Cancel</Button>
            <Button size="sm" variant="destructive" disabled={step === 'busy'} onClick={rotate}>{step === 'busy' ? 'Replacing…' : `Replace the ${noun}`}</Button>
          </>
        )}
      </CardFooter>
    </Card>
  );
}
