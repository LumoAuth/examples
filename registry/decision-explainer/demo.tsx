import * as React from 'react';

import { DecisionExplainer, fromAskResult } from '@/components/decision-explainer';

// The answer of `agent.ask('invoices:refund', { resource: 'invoice:INV-4471' })`.
const answer = {
  allowed: false,
  action: 'invoices:refund',
  reason: 'The agent holds invoices:read. A refund needs invoices:refund.',
  decided_by: 'capability',
  audit_id: 'aud_7c1e02',
  context: { resource: 'invoice:INV-4471' },
};

export default function Demo() {
  return (
    <DecisionExplainer
      decision={fromAskResult('Invoice Copilot', answer)}
      nextSteps={[{ label: 'Ask for approval', onClick: () => {} }, { label: 'How capabilities work', href: '#capabilities' }]}
    />
  );
}

export function States() {
  const base = { subject: 'Invoice Copilot', action: 'invoices:refund', resource: 'invoice:INV-4471' };
  return (
    <div className="grid w-full max-w-3xl items-start gap-4 md:grid-cols-2">
      <DecisionExplainer decision={{ ...base, action: 'invoices:read', allowed: true, decidedBy: 'capability', reason: 'The capability invoices:read covers this action.' }} />
      <DecisionExplainer decision={{ ...base, allowed: false, decidedBy: 'pdp', reason: 'Refunds are allowed for the billing team only.' }} />
      <DecisionExplainer decision={{ ...base, allowed: false, decidedBy: 'deny_override', reason: 'Refunds are blocked for every agent while the audit runs.', auditId: 'aud_9f02' }} />
    </div>
  );
}
