'use client';

import * as React from 'react';
import { ArrowRight, Check, LoaderCircle, ShieldCheck, X } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

/** How the person answers. `redirect`: on the sign-in page of LumoAuth. */
export type StepUpKind = 'code' | 'push' | 'redirect';

export interface StepUpMethod {
  id: string;
  /** `totp`, `sms_otp`, `email_otp`, `push`, `passkey`, `recovery_code`… */
  type: string;
  label: string;
}

export interface StepUpChallenge {
  id: string;
  kind: StepUpKind;
  status: 'waiting' | 'approved' | 'denied' | 'expired';
  method: StepUpMethod;
  /** Other methods that are strong enough for this action. */
  alternatives?: StepUpMethod[];
  /** The number that the person must choose in the LumoAuth app. */
  numberMatch?: number | null;
  expiresAt?: string | null;
}

/** Maps the answer of `POST /mfa/challenges` and `GET /mfa/challenges/{id}`. */
export function fromMfaChallenge(answer: Record<string, any>): StepUpChallenge {
  const method = (m: Record<string, any> | null): StepUpMethod => ({
    id: String(m?.id ?? ''),
    type: String(m?.type ?? ''),
    label: String(m?.display_name ?? 'Your sign-in method'),
  });
  const status = answer.status;
  return {
    id: String(answer.id),
    // A passkey belongs to the address of LumoAuth, so your own page cannot ask for it.
    kind: answer.delivery === 'webauthn' ? 'redirect' : answer.delivery === 'push_sent' ? 'push' : 'code',
    status: status === 'issued' ? 'waiting' : status === 'approved' || status === 'denied' ? status : 'expired',
    method: method(answer.authenticator),
    alternatives: Array.isArray(answer.alternatives) ? answer.alternatives.map(method) : [],
    numberMatch: answer.number_match ?? null,
    expiresAt: answer.expires_at ?? null,
  };
}

const CODE_HINT: Record<string, string> = {
  totp: 'Enter the 6-digit code from your authenticator app.',
  sms_otp: 'We sent a code to your phone. Enter it here.',
  voice_otp: 'You will get a call with a code. Enter it here.',
  email_otp: 'We sent a code to your email address. Enter it here.',
  recovery_code: 'Enter one of your recovery codes. Each code works once.',
};

/** The current time, or null on the server and in the first render. */
function useNow(active: boolean) {
  const [now, setNow] = React.useState<number | null>(null);
  React.useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

export interface StepUpPromptProps {
  /** What the person is about to do: "Pay $1,250.00 to Fabrikam Supplies". */
  action: string;
  /** The open challenge. Leave it out when only a new sign-in can confirm the action. */
  challenge?: StepUpChallenge | null;
  /** Check a code. Throw an Error when it is wrong: its message appears under the field. */
  onSubmitCode?: (code: string) => void | Promise<void>;
  /** Start a new challenge, with another method when `methodId` is set. */
  onRestart?: (methodId?: string) => void | Promise<void>;
  /** Confirm on the sign-in page of LumoAuth. */
  onRedirect?: () => void | Promise<void>;
  onCancel?: () => void;
  className?: string;
}

export function StepUpPrompt({ action, challenge, onSubmitCode, onRestart, onRedirect, onCancel, className }: StepUpPromptProps) {
  const [code, setCode] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  const [choosing, setChoosing] = React.useState(false);
  const inputId = React.useId();
  const now = useNow(Boolean(challenge?.expiresAt) && challenge?.status === 'waiting');

  // A new challenge starts with an empty field.
  React.useEffect(() => {
    setCode('');
    setProblem(null);
    setChoosing(false);
  }, [challenge?.id]);

  const run = async (work?: () => void | Promise<void>) => {
    setBusy(true);
    setProblem(null);
    try {
      await work?.();
    } catch (error) {
      setCode('');
      setProblem(error instanceof Error && error.message ? error.message : 'That did not work. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const kind: StepUpKind = challenge?.kind ?? 'redirect';
  const late = Boolean(challenge?.expiresAt && now !== null && new Date(challenge.expiresAt).getTime() <= now);
  const status = challenge?.status === 'waiting' && late ? 'expired' : (challenge?.status ?? 'waiting');
  const others = challenge?.alternatives ?? [];

  if (status !== 'waiting') {
    const ok = status === 'approved';
    return (
      <Card className={cn('w-full max-w-sm', className)}>
        <CardHeader role="status">
          <CardTitle className="flex items-center gap-2 text-base">
            {ok ? (
              <Check className="size-5 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
            ) : (
              <X className="size-5 text-red-700 dark:text-red-400" aria-hidden="true" />
            )}
            {ok ? 'Confirmed' : status === 'denied' ? 'You denied this request' : 'This request expired'}
          </CardTitle>
          <CardDescription>{ok ? action : `Nothing happened: ${action}`}</CardDescription>
        </CardHeader>
        {problem && <p role="alert" className="px-6 text-sm text-red-700 dark:text-red-400">{problem}</p>}
        {!ok && (
          <CardFooter className="justify-end gap-2">
            {onCancel && <Button variant="ghost" size="sm" onClick={onCancel}>Cancel</Button>}
            {onRestart && <Button size="sm" disabled={busy} onClick={() => run(() => onRestart())}>Try again</Button>}
          </CardFooter>
        )}
      </Card>
    );
  }

  return (
    <Card className={cn('w-full max-w-sm', className)} role="group" aria-label="Confirm it is you">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <ShieldCheck className="size-5 text-muted-foreground" aria-hidden="true" />
          Confirm it is you
        </CardTitle>
        <CardDescription className="text-foreground">{action}</CardDescription>
      </CardHeader>

      <CardContent className="grid grid-cols-1 gap-3 text-sm">
        {kind === 'code' && (
          <form
            className="grid gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (code.trim()) void run(() => onSubmitCode?.(code.trim()));
            }}
          >
            <label htmlFor={inputId} className="text-muted-foreground">
              {CODE_HINT[challenge?.method.type ?? ''] ?? 'Enter your code.'}
            </label>
            <div className="flex gap-2">
              <Input
                id={inputId}
                value={code}
                onChange={(event) => setCode(event.target.value)}
                autoComplete="one-time-code"
                inputMode={challenge?.method.type === 'recovery_code' ? 'text' : 'numeric'}
                aria-invalid={problem ? true : undefined}
                aria-describedby={problem ? `${inputId}-problem` : undefined}
                className="font-mono tracking-widest"
              />
              <Button type="submit" disabled={busy || !code.trim()}>{busy ? 'Checking…' : 'Confirm'}</Button>
            </div>
          </form>
        )}

        {kind === 'push' && (
          <div className="grid justify-items-center gap-2 rounded-md bg-muted/50 p-4 text-center" role="status">
            {challenge?.numberMatch != null && (
              <p className="text-3xl font-semibold tabular-nums">{String(challenge.numberMatch).padStart(2, '0')}</p>
            )}
            <p>
              {challenge?.numberMatch != null
                ? `Choose this number in the LumoAuth app on ${challenge.method.label}.`
                : `Approve the request in the LumoAuth app on ${challenge?.method.label}.`}
            </p>
            <p className="flex items-center gap-2 text-xs text-muted-foreground">
              <LoaderCircle className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
              Waiting for your phone
            </p>
          </div>
        )}

        {kind === 'redirect' && (
          <>
            <p className="text-muted-foreground">You confirm on the sign-in page, and then you come back here.</p>
            <Button disabled={busy || !onRedirect} onClick={() => run(onRedirect)}>
              Continue to sign-in
              <ArrowRight aria-hidden="true" />
            </Button>
          </>
        )}

        {problem && <p id={`${inputId}-problem`} role="alert" className="text-red-700 dark:text-red-400">{problem}</p>}

        {choosing && (
          <ul className="grid gap-1" aria-label="Other methods">
            {others.map((m) => (
              <li key={m.id}>
                <Button
                  variant="outline"
                  size="sm"
                  className="w-full justify-start"
                  disabled={busy}
                  onClick={() => run(() => (m.type === 'passkey' && onRedirect ? onRedirect() : onRestart?.(m.id)))}
                >
                  {m.label}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </CardContent>

      <CardFooter className="justify-between gap-2">
        {others.length > 0 ? (
          <Button variant="ghost" size="sm" aria-expanded={choosing} onClick={() => setChoosing((open) => !open)}>
            Try another way
          </Button>
        ) : (
          <span />
        )}
        {onCancel && <Button variant="ghost" size="sm" onClick={onCancel}>Cancel</Button>}
      </CardFooter>
    </Card>
  );
}
