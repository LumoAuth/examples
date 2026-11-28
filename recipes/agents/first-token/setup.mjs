// Registers the agent of this recipe, with a client ID and secret and two
// capabilities. Run it again at any time.
//
//   node agents/first-token/setup.mjs
//
// The API key needs the scopes admin:agents:read and admin:agents:write.
import { call, ensure, printEnv } from '../../_lib/admin.mjs';

const agent = await ensure('/admin/agents', (a) => a.name === 'Report builder', {
  name: 'Report builder',
  description: 'Reads sales reports and writes a weekly summary.',
  identityType: 'client_secret',
  capabilities: ['reports:read', 'summaries:write'],
});

// LumoAuth shows a secret once, in the answer that creates it. On a second
// run the script therefore asks for a new secret, and the old one stops.
const secret =
  agent.clientSecret ??
  (await call('POST', `/admin/agents/${agent.agentId}/rotate-credentials`)).data.clientSecret;

console.log(`Agent "${agent.name}" is ready. Its client ID is its agent ID.`);
printEnv({ AGENT_CLIENT_ID: agent.agentId, AGENT_CLIENT_SECRET: secret });
