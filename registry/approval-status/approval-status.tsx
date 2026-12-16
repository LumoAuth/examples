'use client';

import * as React from 'react';
import { BellOff, Check, Clock, Hourglass, Mail, MessageSquare, Smartphone, X } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export type ApprovalStatusValue = 'pending' | 'approved' | 'denied' | 'expired' | 'not_delivered';
export type ApprovalChannel = 'phone' | 'chat' | 'portal' | 'email';

export interface ApprovalStatusProps {
  status: ApprovalStatusValue;
  /** The action in plain words. The agent sent it as `reason`. */
  action: string;
  /** The person who was asked. */
  approver: string;
  /** Where the request went. */
  channel?: ApprovalChannel;
  impact?: 'low' | 'medium' | 'high' | 'critical' | null;
  /** When the agent stops waiting (ISO 8601). */
  expiresAt?: string | null;
  /** When the person answered. */
  respondedAt?: string | null;
  /** Lets the person in the conversation stop the request. */
  onCancel?: () => void;
  className?: string;
}

/**
 * Maps the result of `approvals.wait()` or `approvals.getStatus()` to the
 * status of the block. Catch `LumoAuthApprovalNotDeliveredError` yourself
 * and pass `not_delivered`.
 */
export function fromApprovalResult(result: {
  status: 'approved' | 'denied' | 'expired' | 'pending';
  respondedAt: string | null;
  approvedBy: { email: string | null } | null;
}): Pick<ApprovalStatusProps, 'status' | 'respondedAt'> & { approvedBy: string | null } {
  return { status: result.status, respondedAt: result.respondedAt, approvedBy: result.approvedBy?.email ?? null };
}

const CHANNEL = {
  phone: { icon: Smartphone, where: 'on their phone' },
  chat: { icon: MessageSquare, where: 'in the approvals channel' },
  portal: { icon: Hourglass, where: 'in the approvals inbox' },
  email: { icon: Mail, where: 'by email' },
} as const;

/**
 * The current time, or null on the server and in the first render. Reading
 * the clock during render breaks prerendering and hydration, so it is read
 * in an effect.
 */
function useNow(active = true) {
  const [now, setNow] = React.useState<number | null>(null);
  React.useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

function useCountdown(expiresAt: string | null | undefined, active: boolean) {
  const now = useNow(active && Boolean(expiresAt));
  if (!expiresAt || now === null) return null;
  const left = Math.max(0, Math.floor((new Date(expiresAt).getTime() - now) / 1000));
  return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
}

export function ApprovalStatus({
  status,
  action,
  approver,
  channel = 'phone',
  impact,
  expiresAt,
  respondedAt,
  onCancel,
  className,
}: ApprovalStatusProps) {
  const countdown = useCountdown(expiresAt, status === 'pending');
  const { icon: ChannelIcon, where } = CHANNEL[channel];
  const time = respondedAt ? new Date(respondedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : null;

  const view = {
    pending: { icon: ChannelIcon, tone: 'text-foreground', title: `Waiting for ${approver}`, text: `The request is ${where}. Nothing happens until they answer.` },
    approved: { icon: Check, tone: 'text-emerald-700 dark:text-emerald-400', title: `Approved by ${approver}`, text: time ? `At ${time}. The agent continues.` : 'The agent continues.' },
    denied: { icon: X, tone: 'text-red-700 dark:text-red-400', title: `Denied by ${approver}`, text: 'The agent did not perform the action.' },
    expired: { icon: Clock, tone: 'text-muted-foreground', title: 'No answer in time', text: `${approver} did not answer. The agent did not perform the action.` },
    not_delivered: { icon: BellOff, tone: 'text-amber-800 dark:text-amber-400', title: 'The request could not be delivered', text: `${approver} has no device that can receive it. Ask them to add the phone app, or use another way to approve.` },
  }[status];
  const Icon = view.icon;

  return (
    <div
      role="status"
      aria-live="polite"
      className={cn('flex w-full max-w-lg gap-3 rounded-lg border bg-card p-3 text-sm text-card-foreground', className)}
    >
      <span className={cn('mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-muted', view.tone)}>
        <Icon className={cn('size-4', status === 'pending' && 'animate-pulse')} aria-hidden="true" />
      </span>
      <div className="grid min-w-0 flex-1 gap-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className={cn('font-medium', view.tone)}>{view.title}</span>
          {impact && <Badge variant="outline" className="capitalize">{impact} impact</Badge>}
          {status === 'pending' && countdown && (
            // The block is a live region: without aria-hidden, a screen reader reads every second.
            <span className="ml-auto text-xs text-muted-foreground tabular-nums" aria-hidden="true">{countdown}</span>
          )}
        </div>
        <p className="font-medium">{action}</p>
        <p className="text-muted-foreground" suppressHydrationWarning>{view.text}</p>
        {status === 'pending' && onCancel && (
          <div>
            <Button variant="ghost" size="sm" className="-ml-3 h-7" onClick={onCancel}>
              Cancel the request
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
