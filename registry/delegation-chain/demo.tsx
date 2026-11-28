import * as React from 'react';

import { DelegationChain, chainFromToken } from '@/components/delegation-chain';

export default function Demo() {
  return (
    <DelegationChain
      chain={{
        subject: { id: 'usr_01hsample7q2m4', label: 'maya.chen@example.com' },
        actors: [
          { id: 'agt_3d1f9a02', label: 'Coordinator', scopes: ['documents:read', 'warehouse:read', 'reports:write'] },
          { id: 'agt_77c0e5b1', label: 'Searcher', scopes: ['documents:read'] },
        ],
      }}
    />
  );
}

// A token with a nested `act` claim, as a service receives it. The payload is:
// { sub: "usr_01hsample7q2m4", scope: "documents:read",
//   act: { sub: "agt_77c0e5b1", act: { sub: "agt_3d1f9a02" } } }
const payload = { sub: 'usr_01hsample7q2m4', scope: 'documents:read', act: { sub: 'agt_77c0e5b1', act: { sub: 'agt_3d1f9a02' } } };
const token = `eyJhbGciOiJSUzI1NiJ9.${btoa(JSON.stringify(payload)).replace(/=+$/, '')}.signature`;

export function States() {
  return (
    <div className="grid w-full max-w-3xl items-start gap-8 md:grid-cols-3">
      <DelegationChain chain={{ subject: { id: 'usr_01hsample7q2m4', label: 'maya.chen@example.com' }, actors: [] }} />
      <DelegationChain chain={chainFromToken(token)!} />
      <DelegationChain
        maxDepth={3}
        chain={{
          subject: { id: 'usr_01hsample7q2m4' },
          actors: [{ id: 'agt_3d1f9a02', label: 'Coordinator' }, { id: 'agt_77c0e5b1', label: 'Searcher' }, { id: 'agt_b20a6c44', label: 'Summarizer' }],
        }}
      />
    </div>
  );
}
