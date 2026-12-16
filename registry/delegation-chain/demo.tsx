import * as React from 'react';

import { DelegationChain, chainFromToken } from '@/components/delegation-chain';

export default function Demo() {
  return (
    <DelegationChain
      chain={{
        subject: { id: '019f2c41-d7a9-7c0e-95b1-6f00137973d2', label: 'maya.chen@example.com' },
        actors: [
          { id: 'agent_agt_3d1f9a0256c6f001', label: 'Coordinator', scopes: ['documents:read', 'warehouse:read', 'reports:write'] },
          { id: 'agent_agt_77c0e5b137973d2a', label: 'Searcher', scopes: ['documents:read'] },
        ],
      }}
    />
  );
}

// A token with a nested `act` claim, as a service receives it. The payload is:
// { sub: "019f2c41-d7a9-7c0e-95b1-6f00137973d2", scope: "documents:read",
//   act: { sub: "agent_agt_77c0e5b137973d2a", name: "Searcher",
//          act: { sub: "agent_agt_3d1f9a0256c6f001", name: "Coordinator" } } }
const payload = { sub: '019f2c41-d7a9-7c0e-95b1-6f00137973d2', scope: 'documents:read', act: { sub: 'agent_agt_77c0e5b137973d2a', name: 'Searcher', act: { sub: 'agent_agt_3d1f9a0256c6f001', name: 'Coordinator' } } };
const token = `eyJhbGciOiJSUzI1NiJ9.${btoa(JSON.stringify(payload)).replace(/=+$/, '')}.signature`;

export function States() {
  return (
    <div className="grid w-full grid-cols-1 max-w-3xl items-start gap-8 md:grid-cols-3">
      <DelegationChain chain={{ subject: { id: '019f2c41-d7a9-7c0e-95b1-6f00137973d2', label: 'maya.chen@example.com' }, actors: [] }} />
      <DelegationChain chain={chainFromToken(token)!} />
      <DelegationChain
        maxDepth={3}
        chain={{
          subject: { id: '019f2c41-d7a9-7c0e-95b1-6f00137973d2' },
          actors: [{ id: 'agent_agt_3d1f9a0256c6f001', label: 'Coordinator' }, { id: 'agent_agt_77c0e5b137973d2a', label: 'Searcher' }, { id: 'agent_agt_b20a6c4419fe07d3', label: 'Summarizer' }],
        }}
      />
    </div>
  );
}
