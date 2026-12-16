import * as React from 'react';

import { TokenInspector } from '@/components/token-inspector';

// Builds a sample token in the browser. A real token comes from LumoAuth.
const encode = (value: unknown) => btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const sample = (payload: Record<string, unknown>, typ = 'at+jwt') =>
  `${encode({ alg: 'ES256', typ, kid: 'key-2026-11' })}.${encode(payload)}.c2FtcGxlLXNpZ25hdHVyZQ`;

const now = Math.floor(Date.now() / 1000);

const delegated = sample({
  iss: 'https://app.lumoauth.dev/orgs/acme-corp/api/v1',
  sub: '019f2c41-d7a9-7c0e-95b1-6f00137973d2',
  aud: 'https://api.acme.example/invoices',
  scope: 'invoices:read invoices:refund',
  client_id: 'agt_256c6f00137973d2',
  act: { sub: 'agent_agt_256c6f00137973d2', name: 'Invoice Copilot' },
  cnf: { jkt: '0ZcOCORZNYy-DWpqq30jZyJGHTN0d2HglBV3uiguA4I' },
  authorization_details: [{ type: 'payment_initiation', actions: ['refund'], identifier: 'INV-4471' }],
  iat: now - 45,
  exp: now + 555,
});

export default function Demo() {
  return <TokenInspector token={delegated} verified title="Token for the invoices API" />;
}

export function States() {
  return (
    <div className="grid w-full grid-cols-1 max-w-3xl items-start gap-4 md:grid-cols-2">
      <TokenInspector
        title="User token, not checked"
        token={sample({ iss: 'https://app.lumoauth.dev/orgs/acme-corp/api/v1', sub: '019f2c41-d7a9-7c0e-95b1-6f00137973d2', aud: 'https://api.acme.example/wiki', scope: 'openid profile', iat: now - 60, exp: now + 3540 })}
      />
      <div className="grid gap-4">
        <TokenInspector
          title="Expired token"
          verified={false}
          token={sample({ iss: 'https://app.lumoauth.dev/orgs/acme-corp/api/v1', sub: 'agent_agt_91be20c4a7730e15', aud: 'https://deploy.acme.example', scope: 'deployments:rollback', iat: now - 1200, exp: now - 300 })}
        />
        <TokenInspector token="lmo_at_9f2c41d7a9c0e5b1" />
      </div>
    </div>
  );
}
