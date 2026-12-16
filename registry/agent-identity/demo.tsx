import * as React from 'react';

import { AgentBadge, AgentIdentityCard, fromTokenClaims, type AgentIdentityData } from '@/components/agent-identity';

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
    <div className="grid w-full grid-cols-1 max-w-sm gap-4">
      <p className="text-sm leading-7">
        <AgentBadge agent={copilot} /> refunded invoice INV-4471 at 10:42.
      </p>
      <AgentIdentityCard agent={copilot} />
    </div>
  );
}

// The claims of a delegated access token that your API received and verified.
const caller = fromTokenClaims({
  sub: '019f2c41-d7a9-7c0e-95b1-6f00137973d2',
  scope: 'invoices:read',
  act: { sub: 'agent_agt_91be20c4a7730e15', sub_profile: 'ai_agent', name: 'Ledger Agent' },
});

export function States() {
  return (
    <div className="grid w-full grid-cols-1 max-w-3xl gap-4 md:grid-cols-2">
      <AgentIdentityCard agent={{ name: 'Deploy agent', id: 'agt_91be20c4a7730e15', identityType: 'workload', status: 'active' }} />
      <AgentIdentityCard agent={{ ...copilot, status: 'suspended', capabilities: [] }} />
      <AgentIdentityCard agent={{ name: 'Nightly cleanup', id: 'agt_0c77d1aa52e8b946', identityType: 'client_secret', status: 'revoked' }} />
      <AgentIdentityCard agent={{ name: 'unknown-agent-7', registered: false }} />
      <AgentIdentityCard agent={caller} />
      <p className="text-sm leading-7 md:col-span-2">
        In a line of text: <AgentBadge agent={{ name: 'Deploy agent' }} /> acts for itself,{' '}
        <AgentBadge agent={copilot} /> acts for a person, and{' '}
        <AgentBadge agent={{ name: 'Nightly cleanup', status: 'revoked' }} /> is revoked.
      </p>
    </div>
  );
}
