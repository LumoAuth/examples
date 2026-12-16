import * as React from 'react';

import { CapabilityList } from '@/components/capability-list';

export default function Demo() {
  return (
    <CapabilityList
      capabilities={['invoices:read', 'invoices:refund', 'tickets:*', 'customers:read', 'reports:export']}
      needsApproval={['invoices:refund']}
      denied={['reports:export']}
    />
  );
}

const many = ['accounts', 'customers', 'deployments', 'documents', 'invoices', 'reports', 'tickets'].flatMap((r) => [`${r}:read`, `${r}:write`]);

export function States() {
  return (
    <div className="grid w-full grid-cols-1 max-w-3xl items-start gap-4 md:grid-cols-2">
      <div className="grid gap-4">
        <CapabilityList capabilities={[]} />
        <CapabilityList capabilities={['*']} />
      </div>
      <CapabilityList capabilities={many} />
    </div>
  );
}
