import * as React from 'react';

import { RequestAccess, fromForbidden, fromRefusedAsk, type RequestAccessState } from '@/components/request-access';

// A refused answer of the Ask API.
const refused = { allowed: false, action: 'invoices:refund', reason: "Agent lacks required capability for 'invoices:refund'.", decided_by: 'capability' };

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export default function Demo() {
  const [state, setState] = React.useState<RequestAccessState>('missing');
  return (
    <RequestAccess
      agentName="Invoice Copilot"
      action="Refund invoice INV-2093"
      access={fromRefusedAsk(refused)}
      state={state}
      ttlSeconds={300}
      message={state === 'granted' ? 'Checked against the March statement.' : null}
      onRequest={async () => {
        await wait(600);
        setState('waiting');
        setTimeout(() => setState('granted'), 2500);
      }}
      onRetry={() => setState('missing')}
    />
  );
}

// The 403 answers of LumoAuth for a person without the permission, and for a token without the scope.
const noPermission = { error: 'forbidden', status: 403, details: { required_permissions: ['webhooks.edit'] } };
const noScope = { error: 'forbidden', status: 403, details: { required_scopes: ['admin:audit:read'], granted_scopes: ['openid', 'profile'] } };

export function States() {
  const agent = { agentName: 'Invoice Copilot', action: 'Refund invoice INV-2093', access: fromRefusedAsk(refused) };
  return (
    <div className="grid w-full grid-cols-1 max-w-4xl items-start gap-4 md:grid-cols-2">
      <RequestAccess action="Change the webhook of Northwind Labs" access={fromForbidden(noPermission)} />
      <RequestAccess action="See the audit log" access={fromForbidden(noScope)} contact="Write to access@example.com and name the report that you need." />
      <RequestAccess {...agent} state="waiting" />
      <RequestAccess {...agent} state="denied" message="Refunds above $1,000 go through accounting." />
      <RequestAccess {...agent} state="expired" onRequest={() => {}} />
      <RequestAccess {...agent} onRequest={() => Promise.reject(new Error('This agent may not ask for invoices:refund.'))} />
    </div>
  );
}
