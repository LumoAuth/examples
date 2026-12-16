import * as React from 'react';

import { AgentActivity, fromAuditLog, type ActivityEvent } from '@/components/agent-activity';

const at = (time: string) => `2026-11-27T${time}Z`;
const person = 'maya.chen@example.com';
const trace = '4bf92f3577b34da6a3ce929d0e0e4736';

const events: ActivityEvent[] = [
  { id: 'e7', time: at('10:42:31'), type: 'mcp.tool.authorization', summary: 'Called refund_invoice on Invoices MCP', outcome: 'success', onBehalfOf: person, taskId: 'task_refund_4471', taskName: 'Refund INV-4471', traceId: trace },
  { id: 'e6', time: at('10:42:18'), type: 'jit.permission_approved', summary: 'Maya Chen approved refund on payment_initiation INV-4471', outcome: 'approval', onBehalfOf: person, taskId: 'task_refund_4471', taskName: 'Refund INV-4471', traceId: trace },
  { id: 'e5', time: at('10:40:02'), type: 'jit.permission_requested', summary: 'Asked for the permission to refund INV-4471', outcome: 'approval', onBehalfOf: person, taskId: 'task_refund_4471', taskName: 'Refund INV-4471', traceId: trace },
  { id: 'e4', time: at('10:39:57'), type: 'agent.capability_check_denied', summary: 'Asked to run invoices:refund', outcome: 'refused', reason: 'The agent lacks the capability invoices:refund.', onBehalfOf: person, taskId: 'task_refund_4471', taskName: 'Refund INV-4471', traceId: trace },
  { id: 'e3', time: at('10:39:51'), type: 'mcp.tool.authorization', summary: 'Called list_invoices on Invoices MCP', outcome: 'success', onBehalfOf: person, traceId: trace },
  { id: 'e2', time: at('10:39:44'), type: 'oauth.token_exchange', summary: 'Received a token to act for Maya Chen', outcome: 'success', onBehalfOf: person },
  { id: 'e1', time: at('10:39:40'), type: 'oauth.agent_token_issued', summary: 'Signed in with its own key', outcome: 'success' },
];

export default function Demo() {
  return <AgentActivity events={events} traceHref={(id) => `#trace-${id}`} onLoadMore={() => {}} />;
}

// Rows of `GET /admin/audit-logs`, as the server sends them.
const rows = [
  { id: 48858, createdAt: at('10:40:02'), eventType: 'jit.permission_requested', action: 'request', severity: 'notice', message: 'JIT permission requested', status: 'success', actorName: 'Invoice Copilot', targetName: 'Invoice Copilot', traceId: null },
  { id: 48856, createdAt: at('10:39:57'), eventType: 'agent.capability_check_denied', action: 'authorize', severity: 'warning', message: "Agent capability check denied for 'invoices:refund'.", status: 'failure', actorName: 'Invoice Copilot', targetName: 'Invoice Copilot', traceId: null },
  { id: 48855, createdAt: at('10:39:40'), eventType: 'oauth.agent_token_issued', action: 'authenticate', severity: 'info', message: 'Agent credentials token issued', status: 'success', actorName: 'Invoice Copilot', targetName: 'Invoice Copilot', traceId: null },
];

export function States() {
  return (
    <div className="grid w-full grid-cols-1 max-w-xl gap-4">
      <AgentActivity events={[]} />
      <AgentActivity events={rows.map((row) => fromAuditLog(row))} />
    </div>
  );
}
