'use client';

import * as React from 'react';
import { ArrowRight, Check, ReceiptText, ShieldAlert, X } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';

export interface PaymentData {
  /** The reference of the payment in your own records. The consent names it. */
  reference: string;
  payee: string;
  amount: number;
  /** ISO 4217: `USD`, `EUR`. */
  currency: string;
  fromAccount?: string;
  purpose?: string;
  /** The date of the payment (ISO 8601, a date without a time). */
  date?: string;
}

export type PaymentConsentState =
  /** The person reviews the payment. */
  | 'review'
  /** The person approved it, and your server started the payment. */
  | 'approved'
  /** The person pressed Cancel on the consent page. */
  | 'declined'
  /** The grant is for another payment, or your server refused this one. */
  | 'refused';

export interface PaymentConsentProps {
  payment: PaymentData;
  state?: PaymentConsentState;
  /** Why the payment was refused, in plain words. */
  reason?: string | null;
  /** Send the person to the consent page of LumoAuth. */
  onContinue?: () => void | Promise<void>;
  onCancel?: () => void;
  className?: string;
}

export function PaymentConsent({ payment, state = 'review', reason, onContinue, onCancel, className }: PaymentConsentProps) {
  const [busy, setBusy] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  // A fixed locale gives the same text on the server and in the browser.
  const amount = new Intl.NumberFormat('en-US', { style: 'currency', currency: payment.currency }).format(payment.amount);
  const date = payment.date && new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${payment.date.slice(0, 10)}T00:00:00Z`));

  const go = async () => {
    setBusy(true);
    setProblem(null);
    try {
      await onContinue?.();
    } catch (error) {
      setProblem(error instanceof Error && error.message ? error.message : 'The consent page did not open. Try again.');
      setBusy(false);
    }
  };

  const head = {
    review: { Icon: ReceiptText, title: 'Review this payment', style: 'text-muted-foreground' },
    approved: { Icon: Check, title: 'You approved this payment', style: 'text-emerald-700 dark:text-emerald-400' },
    declined: { Icon: X, title: 'You did not approve this payment', style: 'text-muted-foreground' },
    refused: { Icon: ShieldAlert, title: 'This payment was refused', style: 'text-red-700 dark:text-red-400' },
  }[state];
  const rows = ([
    ['To', payment.payee],
    ['From', payment.fromAccount],
    ['For', payment.purpose],
    ['Date', date],
    ['Reference', payment.reference],
  ] as const).filter(([, value]) => value);

  return (
    <Card className={cn('w-full max-w-sm', className)}>
      <CardHeader role={state === 'review' ? undefined : 'status'}>
        <CardTitle className="flex items-center gap-2 text-base">
          <head.Icon className={cn('size-5 shrink-0', head.style)} aria-hidden="true" />
          {head.title}
        </CardTitle>
        {state === 'declined' && <CardDescription>No money was sent.</CardDescription>}
        {state === 'refused' && <CardDescription>{reason ?? 'The approval is for another payment. No money was sent.'}</CardDescription>}
      </CardHeader>
      <CardContent className="grid grid-cols-1 gap-4 text-sm">
        <p className={cn('text-3xl font-semibold tabular-nums', (state === 'declined' || state === 'refused') && 'text-muted-foreground')}>{amount}</p>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
          {rows.map(([name, value]) => (
            <React.Fragment key={name}>
              <dt className="text-muted-foreground">{name}</dt>
              <dd className="min-w-0 text-right font-medium break-words">{value}</dd>
            </React.Fragment>
          ))}
        </dl>
        {state === 'review' && (
          <p className="text-xs text-muted-foreground">On the next page you approve this payment only. It names the reference {payment.reference}.</p>
        )}
        {problem && <p role="alert" className="text-red-700 dark:text-red-400">{problem}</p>}
      </CardContent>
      {state !== 'approved' && (onContinue || onCancel) && (
        <CardFooter className="justify-end gap-2">
          {onCancel && state === 'review' && <Button variant="ghost" onClick={onCancel}>Cancel</Button>}
          {onContinue && (
            <Button disabled={busy} onClick={go} variant={state === 'review' ? 'default' : 'outline'}>
              {busy ? 'Opening…' : state === 'review' ? 'Continue to approve' : 'Review again'}
              {state === 'review' && !busy && <ArrowRight aria-hidden="true" />}
            </Button>
          )}
        </CardFooter>
      )}
    </Card>
  );
}
