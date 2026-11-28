import * as React from 'react';

import { HowThisWorks, type FlowStep } from '@/components/how-this-works';

const encode = (value: unknown) => btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const now = Math.floor(Date.now() / 1000);
const token = `${encode({ alg: 'ES256', typ: 'at+jwt' })}.${encode({
  iss: 'https://app.lumoauth.dev/orgs/acme-corp/api/v1',
  sub: 'agt_256c6f00137973d2',
  aud: 'https://mcp.acme.example/invoices',
  scope: 'mcp:read',
  iat: now - 20,
  exp: now + 280,
})}.c2FtcGxl`;

const docs = 'https://docs.lumoauth.dev';

const flow: FlowStep[] = [
  { id: 'challenge', title: 'The agent calls the server with no token', state: 'done', request: { method: 'POST', url: 'https://mcp.acme.example/invoices' }, status: 401, note: 'The answer points at the protected resource metadata of the server.', docsHref: `${docs}/mcp/resource-metadata` },
  { id: 'token', title: 'The agent asks for a token for this server', state: 'done', request: { method: 'POST', url: '/orgs/acme-corp/api/v1/oauth/token' }, status: 200, note: 'The audience of the token is the server. No other API accepts it.', token, docsHref: `${docs}/mcp/authorization-flow` },
  { id: 'read', title: 'The agent calls list_invoices', state: 'done', request: { method: 'POST', url: 'https://mcp.acme.example/invoices' }, status: 200, note: 'The server verified the token and ran the tool.' },
  { id: 'refund', title: 'The agent calls refund_invoice', state: 'failed', request: { method: 'POST', url: 'https://mcp.acme.example/invoices' }, status: 403, error: 'Refused: the agent holds invoices:read. A refund needs the approval of a person.', docsHref: `${docs}/agents/jit` },
  { id: 'approval', title: 'The agent asks a person for the permission', state: 'active', request: { method: 'POST', url: '/orgs/acme-corp/api/v1/jit/request' }, note: 'The request waits in the approvals inbox.' },
  { id: 'retry', title: 'The agent calls refund_invoice again', state: 'pending' },
];

export default function Demo() {
  return <HowThisWorks steps={flow} />;
}

export function States() {
  return <HowThisWorks steps={flow.slice(0, 2)} defaultOpen={false} />;
}
