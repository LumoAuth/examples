// Registers the agent of this recipe in your organization, with a client ID
// and secret. The programs use it to get a token. Run it again at any time.
//
//   LUMOAUTH_URL=https://eu.app.lumoauth.dev node b2b/eu-region/setup.mjs
//
// The API key needs the scopes admin:agents:read and admin:agents:write.
import { call, ensure, printEnv, url } from '../../_lib/admin.mjs';

const agent = await ensure('/admin/agents', (a) => a.name === 'EU invoice archiver', {
  name: 'EU invoice archiver',
  description: 'Stores the invoices of European customers in the EU region.',
  identityType: 'client_secret',
  capabilities: ['invoices:read'],
});

// LumoAuth shows a secret once, in the answer that creates it. On a second
// run the script therefore asks for a new secret, and the old one stops.
const secret =
  agent.clientSecret ??
  (await call('POST', `/admin/agents/${agent.agentId}/rotate-credentials`)).data.clientSecret;

console.log(`Agent "${agent.name}" is ready at ${url}.`);
printEnv({ AGENT_CLIENT_ID: agent.agentId, AGENT_CLIENT_SECRET: secret });
