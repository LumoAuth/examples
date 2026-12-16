// Registers the agent of this recipe, and prints what you and the partner
// enter in the portal. Run it again at any time.
//
//   node agents/issue-a-workload-grant/setup.mjs
//
// The API key needs the scopes admin:agents:read and admin:agents:write.
import { api, call, ensure, printEnv } from '../../_lib/admin.mjs';

const partnerIssuer = process.env.PARTNER_ISSUER;
if (!partnerIssuer) {
  console.error('Set PARTNER_ISSUER first: the issuer identifier of the authorization server of the partner.');
  process.exit(1);
}

const agent = await ensure('/admin/agents', (a) => a.name === 'Incident router', {
  name: 'Incident router',
  description: 'Opens tickets in the help desk of a partner.',
  identityType: 'client_secret',
  // What the agent may do in your own organization. What it may do at the
  // partner is in the entry of the authorization server, and at the partner.
  capabilities: ['incidents:read'],
});

// LumoAuth shows a secret once, in the answer that creates it. On a second
// run the script therefore asks for a new secret, and the old one stops.
const secret =
  agent.clientSecret ??
  (await call('POST', `/admin/agents/${agent.agentId}/rotate-credentials`)).data.clientSecret;

console.log(`Agent "${agent.name}" is ready.

In your organization, add an authorization server with these values:

Issuer identifier    ${partnerIssuer}
Which agents         ${agent.name} (${agent.agentId})
Scopes               tickets:read tickets:write

The partner registers your organization as an agent platform with these values:

Issuer identifier         ${api}
Keys                      from the issuer's metadata
Resources                 https://tickets.example.com/mcp
Scopes for every agent    tickets:read tickets:write`);
printEnv({ AGENT_CLIENT_ID: agent.agentId, AGENT_CLIENT_SECRET: secret, PARTNER_ISSUER: partnerIssuer });
