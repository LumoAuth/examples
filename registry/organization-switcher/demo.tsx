import * as React from 'react';

import { OrganizationSwitcher, type CustomerOrganization } from '@/components/organization-switcher';

const organizations: CustomerOrganization[] = [
  { slug: 'acme-retail', name: 'Acme Retail Group', role: 'admin' },
  { slug: 'globex-logistics', name: 'Globex Logistics', role: 'member' },
  { slug: 'umbrella-health', name: 'Umbrella Health', role: 'member' },
];

export default function Demo() {
  const [current, setCurrent] = React.useState('acme-retail');
  return (
    <div className="grid min-h-64 w-full max-w-md content-start gap-3">
      <header className="flex items-center justify-between rounded-lg border bg-card p-2">
        <OrganizationSwitcher
          organizations={organizations}
          current={current}
          onSwitch={setCurrent}
          pendingInvitations={1}
          portalHref={(slug) => `#portal-${slug}`}
        />
        <span className="pr-2 text-sm text-muted-foreground">Coretable</span>
      </header>
      <p className="text-sm text-muted-foreground">
        Open the menu. Choosing an organization calls <code className="font-mono text-xs">onSwitch</code>, where your app starts sign-in again.
      </p>
    </div>
  );
}

export function States() {
  return (
    <div className="flex w-full max-w-md flex-wrap items-center gap-6">
      <OrganizationSwitcher organizations={organizations.slice(1, 2)} current="globex-logistics" />
      <OrganizationSwitcher organizations={organizations.slice(1)} current="umbrella-health" />
    </div>
  );
}
