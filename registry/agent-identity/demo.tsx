import * as React from 'react';

import { AgentBadge, AgentIdentityCard, type AgentIdentityData } from '@/components/agent-identity';

const copilot: AgentIdentityData = {
  name: 'Invoice Copilot',
  id: 'agt_256c6f00137973d2',
  identityType: 'aauth',
  status: 'active',
  onBehalfOf: 'maya.chen@example.com',
  capabilities: ['invoices:read', 'tickets:*'],
};

export default function Demo() {
  return (
    <div className="grid w-full max-w-sm gap-4">
      <p className="text-sm leading-7">
        <AgentBadge agent={copilot} /> refunded invoice INV-4471 at 10:42.
      </p>
      <AgentIdentityCard agent={copilot} />
    </div>
  );
}

export function States() {
  return (
    <div className="grid w-full max-w-3xl gap-4 md:grid-cols-2">
      <AgentIdentityCard agent={{ name: 'Deploy agent', id: 'agt_91be20c4', identityType: 'workload', status: 'active' }} />
      <AgentIdentityCard agent={{ ...copilot, status: 'suspended', capabilities: [] }} />
      <AgentIdentityCard agent={{ name: 'Nightly cleanup', id: 'agt_0c77d1aa', identityType: 'client_secret', status: 'revoked' }} />
      <AgentIdentityCard agent={{ name: 'unknown-agent-7', registered: false }} />
      <p className="text-sm leading-7 md:col-span-2">
        In a line of text: <AgentBadge agent={{ name: 'Deploy agent' }} /> acts for itself,{' '}
        <AgentBadge agent={copilot} /> acts for a person, and{' '}
        <AgentBadge agent={{ name: 'Nightly cleanup', status: 'revoked' }} /> is revoked.
      </p>
    </div>
  );
}
