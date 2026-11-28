// Registers the agent of this recipe. It may act for users, which a request
// to the phone of a person needs. Run it again at any time.
//
//   node approvals/push-approval/setup.mjs
//
// The API key needs the scopes admin:agents:read and admin:agents:write.
import { call, ensure, printEnv } from '../../_lib/admin.mjs';

const agent = await ensure('/admin/agents', (a) => a.name === 'Payments agent', {
  name: 'Payments agent',
  description: 'Prepares wire transfers, and asks the person before it sends one.',
  identityType: 'client_secret',
  capabilities: ['payments:prepare'],
  // The switch "May act on behalf of users" of the portal.
  canActOnBehalfOfUsers: true,
});

// LumoAuth shows a secret once, in the answer that creates it. On a second
// run the script therefore asks for a new secret, and the old one stops.
const secret =
  agent.clientSecret ??
  (await call('POST', `/admin/agents/${agent.agentId}/rotate-credentials`)).data.clientSecret;

console.log(`Agent "${agent.name}" is ready.`);
printEnv({ AGENT_CLIENT_ID: agent.agentId, AGENT_CLIENT_SECRET: secret });
