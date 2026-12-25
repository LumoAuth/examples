// Registers the agent of this recipe. Its card is not public yet: you publish
// it in the portal, as the page describes. Run this script again at any time.
//
//   node agents/agent-cards/setup.mjs
//
// The API key needs the scopes admin:agents:read and admin:agents:write.
import { call, ensure, org, printEnv, url } from '../../_lib/admin.mjs';

const agent = await ensure('/admin/agents', (a) => a.name === 'Travel booking agent', {
  name: 'Travel booking agent',
  description: 'Searches flights and hotels, and books a trip after approval.',
  identityType: 'client_secret',
  capabilities: ['trips:search', 'trips:book'],
});

// LumoAuth shows a secret once, in the answer that creates it. On a second
// run the script therefore asks for a new secret, and the old one stops.
const secret =
  agent.clientSecret ??
  (await call('POST', `/admin/agents/${agent.agentId}/rotate-credentials`)).data.clientSecret;

console.log(`Agent "${agent.name}" is ready. Publish its card on this page of the portal:`);
console.log(`${url}/orgs/${org}/portal/agents/${agent.id}/edit`);
printEnv({ LUMOAUTH_AGENT_CLIENT_ID: agent.agentId, LUMOAUTH_AGENT_CLIENT_SECRET: secret });
