import * as React from 'react';

import { AuditLogTable, EMPTY_FILTER, fromAuditRow, type AuditFilter } from '@/components/audit-log-table';

const at = (time: string) => `2026-11-27T${time}Z`;

// Rows of `GET /admin/audit-logs`.
const rows = [
  { id: 48861, createdAt: at('10:41:02'), eventType: 'jit.permission_approved', action: 'approve', severity: 'notice', message: 'JIT permission approved', status: 'success', actorName: 'maya.chen@example.com', actorType: 'user', targetName: 'Invoice Copilot', ipAddress: '203.0.113.0/24', traceId: '4bf92f3577b34da6a3ce929d0e0e4736' },
  { id: 48858, createdAt: at('10:40:02'), eventType: 'jit.permission_requested', action: 'request', severity: 'notice', message: 'JIT permission requested', status: 'success', actorName: 'Invoice Copilot', actorType: 'agent', targetName: 'Invoice Copilot', ipAddress: '198.51.100.0/24', traceId: '4bf92f3577b34da6a3ce929d0e0e4736' },
  { id: 48856, createdAt: at('10:39:57'), eventType: 'agent.capability_check_denied', action: 'authorize', severity: 'warning', message: "Agent capability check denied for 'invoices:refund'.", status: 'failure', actorName: 'Invoice Copilot', actorType: 'agent', targetName: 'Invoice Copilot', ipAddress: '198.51.100.0/24', traceId: '4bf92f3577b34da6a3ce929d0e0e4736' },
  { id: 48855, createdAt: at('10:39:40'), eventType: 'oauth.agent_token_issued', action: 'authenticate', severity: 'info', message: 'Agent credentials token issued', status: 'success', actorName: 'Invoice Copilot', actorType: 'agent', targetName: 'Invoice Copilot', ipAddress: '198.51.100.0/24', traceId: null },
  { id: 48831, createdAt: at('09:12:11'), eventType: 'agent.suspended', action: 'update', severity: 'warning', message: null, status: 'success', actorName: 'dana.whitfield@example.com', actorType: 'user', targetName: 'Deploy agent', ipAddress: '203.0.113.0/24', traceId: null },
];
const PAGE_SIZE = 3;

export default function Demo() {
  const [filter, setFilter] = React.useState<AuditFilter>(EMPTY_FILTER);
  const found = rows.filter((row) =>
    (!filter.status || row.status === filter.status) &&
    (!filter.severity || row.severity === filter.severity) &&
    (!filter.search || `${row.eventType} ${row.message} ${row.actorName} ${row.targetName}`.toLowerCase().includes(filter.search.toLowerCase())));
  const events = found.slice((filter.page - 1) * PAGE_SIZE, filter.page * PAGE_SIZE).map(fromAuditRow);
  return (
    <AuditLogTable
      events={events}
      filter={filter}
      onFilter={setFilter}
      page={{ page: filter.page, totalPages: Math.ceil(found.length / PAGE_SIZE), total: found.length }}
    />
  );
}

export function States() {
  return (
    <div className="grid w-full grid-cols-1 gap-8">
      <AuditLogTable events={[]} filter={{ ...EMPTY_FILTER, search: 'invoices:export' }} onFilter={() => {}} />
      <AuditLogTable events={[]} filter={EMPTY_FILTER} onFilter={() => {}} loading />
      <AuditLogTable events={[]} filter={EMPTY_FILTER} onFilter={() => {}} problem="You do not have permission to see the audit log." />
    </div>
  );
}
