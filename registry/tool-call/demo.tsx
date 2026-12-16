import * as React from 'react';

import { ToolCall, fromAskResult, type ToolCallData } from '@/components/tool-call';

const audit = (id: string) => `#audit-${id}`;

// The answer of `agent.ask('invoices:refund', …)`, as the Ask API sends it.
const refused = fromAskResult({
  allowed: false,
  action: 'invoices:refund',
  reason: "Agent lacks required capability for 'invoices:refund'.",
  decided_by: 'capability',
  audit_id: '1b0ecf0b8ebd046c',
});

const calls: ToolCallData[] = [
  {
    id: 'call_1',
    tool: 'list_invoices',
    server: 'Invoices MCP',
    args: { customer: '2291', status: 'open' },
    decision: 'allowed',
    decidedBy: 'capability',
    status: 'done',
    result: '3 open invoices, 1,240.00 USD in total.',
  },
  { id: 'call_2', tool: 'refund_invoice', server: 'Invoices MCP', args: { invoice: 'INV-4471', amount: '400.00 USD' }, ...refused },
];

export default function Demo() {
  return (
    <div className="grid w-full grid-cols-1 max-w-lg gap-3">
      {calls.map((call) => (
        <ToolCall key={call.id} call={call} auditHref={audit} defaultOpen={call.id === 'call_2'} />
      ))}
    </div>
  );
}

export function States() {
  const base = { tool: 'refund_invoice', server: 'Invoices MCP', args: { invoice: 'INV-4471' } };
  return (
    <div className="grid w-full grid-cols-1 max-w-lg gap-3">
      <ToolCall call={{ ...base, id: 'a', decision: 'allowed', status: 'running' }} />
      <ToolCall
        call={{ ...base, id: 'b', decision: 'needs_approval', reason: 'A refund above 100 USD needs the approval of a person.', decidedBy: 'pdp' }}
        onRequestApproval={() => {}}
      />
      <ToolCall
        call={{ ...base, id: 'c', decision: 'refused', reason: 'Refunds are blocked for every agent while the audit runs.', decidedBy: 'deny_override', auditId: '9f02c41d7a9c0e5b' }}
        auditHref={audit}
      />
      <ToolCall call={{ ...base, id: 'd', decision: 'budget_exceeded', reason: 'The agent used its budget for today. A new day starts at 00:00 UTC.' }} />
      <ToolCall call={{ ...base, id: 'e', decision: 'allowed', status: 'error', result: 'The invoice service did not answer.' }} />
    </div>
  );
}
