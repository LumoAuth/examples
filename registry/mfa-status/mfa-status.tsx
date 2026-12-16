'use client';

import * as React from 'react';
import { Fingerprint, KeyRound, LifeBuoy, Mail, MessageSquare, ShieldAlert, ShieldCheck, Smartphone } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';

export interface SignInMethod {
  id: string;
  /** `passkey`, `push`, `totp`, `sms_otp`, `voice_otp`, `email_otp` or `recovery_code`. */
  type: string;
  label: string;
  isDefault?: boolean;
  /** How strong the method is, in one word: "Strongest", "Standard". */
  strength?: string;
  createdAt?: string | null;
  lastUsedAt?: string | null;
  /** A pending method was added and not verified yet. */
  state?: 'active' | 'pending' | 'suspended';
}

export interface MfaStatusData {
  /** `protected`: two methods or more. `add_backup`: one method. `at_risk`: none. */
  status: 'protected' | 'add_backup' | 'at_risk';
  methods: SignInMethod[];
  /** Recovery codes that are left. Null when the person has none. */
  recoveryCodesLeft?: number | null;
  /** The type that LumoAuth recommends to add next. */
  recommended?: string | null;
}

/** Maps the answer of `GET /me/authenticators`. */
export function fromAuthenticators(answer: Record<string, any>): MfaStatusData {
  const list: Array<Record<string, any>> = Array.isArray(answer.authenticators) ? answer.authenticators : [];
  return {
    status: answer.status === 'protected' || answer.status === 'add_backup' ? answer.status : 'at_risk',
    // The recovery codes have their own line.
    methods: list.filter((a) => a.type !== 'recovery_code').map((a) => ({
      id: String(a.id),
      type: a.type,
      label: a.display_name ?? a.type,
      isDefault: Boolean(a.is_default),
      strength: a.tier_label,
      createdAt: a.created_at ?? null,
      lastUsedAt: a.last_used_at ?? null,
      state: a.state,
    })),
    recoveryCodesLeft: answer.recovery_codes?.remaining ?? null,
    recommended: answer.recommended_type ?? null,
  };
}

const ICON: Record<string, typeof KeyRound> = {
  passkey: Fingerprint,
  push: Smartphone,
  totp: KeyRound,
  sms_otp: MessageSquare,
  voice_otp: MessageSquare,
  email_otp: Mail,
};

const TYPE: Record<string, string> = {
  passkey: 'a passkey',
  push: 'the LumoAuth app',
  totp: 'an authenticator app',
  sms_otp: 'a phone number',
  voice_otp: 'a phone number',
  email_otp: 'codes by email',
};

const SUMMARY = {
  protected: { title: 'Your account is protected', text: 'You have more than one way to confirm it is you.', good: true },
  add_backup: { title: 'Add a second method', text: 'With one method only, a lost phone or key can lock you out.', good: false },
  at_risk: { title: 'Your account has no second step', text: 'A password alone can be stolen. Add a method that only you have.', good: false },
};

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' });

export interface MfaStatusProps {
  data: MfaStatusData;
  /** Open the page where the person adds and removes methods. */
  onManage?: () => void;
  /** Open the page where the person adds the recommended method. */
  onAdd?: (type: string | null) => void;
  className?: string;
}

export function MfaStatus({ data, onManage, onAdd, className }: MfaStatusProps) {
  const summary = SUMMARY[data.status];
  const Shield = summary.good ? ShieldCheck : ShieldAlert;
  const codes = data.recoveryCodesLeft;
  const add = data.recommended && TYPE[data.recommended] ? `Add ${TYPE[data.recommended]}` : 'Add a method';

  return (
    <Card className={cn('w-full max-w-lg', className)}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Shield
            className={cn('size-5 shrink-0', summary.good ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-800 dark:text-amber-400')}
            aria-hidden="true"
          />
          {summary.title}
        </CardTitle>
        <CardDescription>{summary.text}</CardDescription>
      </CardHeader>

      {(data.methods.length > 0 || codes != null) && (
        <CardContent>
          <ul className="divide-y rounded-lg border text-sm" aria-label="Sign-in methods">
            {data.methods.map((m) => {
              const Icon = ICON[m.type] ?? KeyRound;
              return (
                <li key={m.id} className="flex items-start gap-3 p-3">
                  <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <div className="grid min-w-0 flex-1 gap-0.5">
                    <p className="flex flex-wrap items-center gap-2 font-medium">
                      <span className="break-words">{m.label}</span>
                      {m.isDefault && <Badge variant="secondary">Default</Badge>}
                      {m.state === 'pending' && (
                        <Badge className="border-transparent bg-amber-500/15 text-amber-800 dark:text-amber-400">Not finished</Badge>
                      )}
                      {m.state === 'suspended' && (
                        <Badge className="border-transparent bg-red-500/15 text-red-700 dark:text-red-400">Suspended</Badge>
                      )}
                    </p>
                    <p className="text-xs text-muted-foreground" suppressHydrationWarning>
                      {m.lastUsedAt ? `Last used ${day(m.lastUsedAt)}` : m.createdAt ? `Added ${day(m.createdAt)}, never used` : 'Never used'}
                    </p>
                  </div>
                  {m.strength && <span className="shrink-0 text-xs text-muted-foreground">{m.strength}</span>}
                </li>
              );
            })}
            {codes != null && (
              <li className="flex items-start gap-3 p-3">
                <LifeBuoy className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <div className="grid flex-1 gap-0.5">
                  <p className="font-medium">Recovery codes</p>
                  <p className={cn('text-xs', codes <= 2 ? 'text-amber-800 dark:text-amber-400' : 'text-muted-foreground')}>
                    {codes === 0 ? 'You used all of them. Make new ones.' : `${codes} left${codes <= 2 ? '. Make new ones soon.' : ''}`}
                  </p>
                </div>
              </li>
            )}
          </ul>
        </CardContent>
      )}

      {(onManage || onAdd) && (
        <CardFooter className="flex-wrap gap-2">
          {onAdd && data.status !== 'protected' && <Button size="sm" onClick={() => onAdd(data.recommended ?? null)}>{add}</Button>}
          {onManage && <Button size="sm" variant="outline" onClick={onManage}>Manage sign-in methods</Button>}
        </CardFooter>
      )}
    </Card>
  );
}
