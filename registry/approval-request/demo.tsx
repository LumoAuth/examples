import * as React from 'react';

import { ApprovalRequest, fromJitRequest, type ApprovalRequestData } from '@/components/approval-request';

// A row of `GET /jit/pending`, as the server sends it.
const row = {
  request_id: 'jit_8f2c41d7a9',
  agent_id: 'agt_256c6f00137973d2',
  agent_name: 'Invoice Copilot',
  task_id: 'task_refund_4471',
  risk_level: 'high',
  authorization_details: [{ type: 'payment_initiation', actions: ['refund'], identifier: 'INV-4471', amount: '400.00 USD' }],
  justification: 'The customer was charged twice for the March invoice. The second charge must go back.',
  requested_ttl: 600,
  on_behalf_of: 'maya.chen@example.com',
  expires_at: new Date(Date.now() + 9 * 60_000 + 20_000).toISOString(),
};

const pending: ApprovalRequestData = { ...fromJitRequest(row), summary: 'Refund 400.00 USD on invoice INV-4471' };

export default function Demo() {
  const [request, setRequest] = React.useState(pending);
  const decide = (state: 'approved' | 'denied') => async () => {
    await new Promise((resolve) => setTimeout(resolve, 700));
    setRequest((current) => ({ ...current, state, decidedBy: 'you', decidedAt: new Date().toISOString() }));
  };
  return <ApprovalRequest request={request} onApprove={decide('approved')} onDeny={decide('denied')} />;
}

export function States() {
  const base = { ...pending, justification: null, details: [], expiresAt: null };
  return (
    <div className="grid w-full max-w-3xl gap-4 md:grid-cols-2">
      <ApprovalRequest request={{ ...base, state: 'approved', decidedBy: 'maya.chen@example.com', decidedAt: '2026-11-27T10:42:00Z' }} />
      <ApprovalRequest request={{ ...base, state: 'denied', decidedBy: 'maya.chen@example.com', decidedAt: '2026-11-27T10:42:00Z' }} />
      <ApprovalRequest
        request={{ ...base, impact: 'low', summary: 'Refund 12.00 USD on invoice INV-4502', state: 'approved', decidedBy: 'the rule "Refunds under 100 USD"' }}
      />
      <ApprovalRequest request={{ ...base, state: 'expired' }} />
      <ApprovalRequest
        request={{ ...base, impact: 'critical', summary: 'Delete the production database "orders"' }}
        disabledReason="Only a member of the on-call team can decide this request."
      />
    </div>
  );
}
