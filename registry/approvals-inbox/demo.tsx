import * as React from 'react';

import { ApprovalsInbox } from '@/components/approvals-inbox';
import type { ApprovalRequestData } from '@/components/approval-request';

const inMinutes = (n: number) => new Date(Date.now() + n * 60_000).toISOString();

const sample: ApprovalRequestData[] = [
  {
    id: 'jit_8f2c41d7a9',
    agentName: 'Invoice Copilot',
    onBehalfOf: 'maya.chen@example.com',
    summary: 'Wants to refund on payment_initiation INV-4471',
    justification: 'The customer was charged twice for the March invoice.',
    impact: 'high',
    details: [{ type: 'payment_initiation', actions: ['refund'], identifier: 'INV-4471' }],
    ttlSeconds: 600,
    expiresAt: inMinutes(9),
  },
  {
    id: 'jit_1b7de0c312',
    agentName: 'Deploy agent',
    summary: 'Wants to rollback on deployment checkout',
    justification: 'Error rate went from 0.2% to 9% after release 4.2.1.',
    impact: 'critical',
    details: [{ type: 'deployment', actions: ['rollback'], identifier: 'checkout', locations: ['production'] }],
    ttlSeconds: 900,
    expiresAt: inMinutes(4),
  },
  {
    id: 'jit_55a0c9e2f4',
    agentName: 'Support Triage Agent',
    onBehalfOf: 'olivia.brooks@example.com',
    summary: 'Wants to read on billing_history customer-2291',
    impact: 'low',
    ttlSeconds: 300,
    expiresAt: inMinutes(13),
  },
];

export default function Demo() {
  const [requests, setRequests] = React.useState(sample);
  const decide = async (id: string) => {
    await new Promise((resolve) => setTimeout(resolve, 600));
    setRequests((list) => list.filter((r) => r.id !== id));
  };
  return <ApprovalsInbox requests={requests} onApprove={decide} onDeny={decide} />;
}

export function States() {
  return (
    <div className="grid w-full grid-cols-1 max-w-4xl gap-4">
      <ApprovalsInbox requests={[]} />
      <ApprovalsInbox requests={[]} loading />
      <ApprovalsInbox requests={[]} error="The requests could not be loaded. Your session may have ended." />
    </div>
  );
}
