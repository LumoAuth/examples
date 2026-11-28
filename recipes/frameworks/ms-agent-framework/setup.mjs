// Registers the agent of this recipe, "Contract desk agent", which may read
// contracts and nothing else, and prints its client ID and secret. Run it
// again at any time.
//
//   node frameworks/ms-agent-framework/setup.mjs
//
// The API key needs the scopes admin:agents:read and admin:agents:write.
import { call, ensure, printEnv } from '../../_lib/admin.mjs';

const agent = await ensure('/admin/agents', (a) => a.name === 'Contract desk agent', {
  name: 'Contract desk agent',
  description: 'Reads contracts for the legal team. It may not sign them.',
  identityType: 'client_secret',
  capabilities: ['contracts:read'],
});

// LumoAuth shows a secret once, in the answer that creates it. On a second
// run the script therefore asks for a new secret, and the old one stops.
const secret =
  agent.clientSecret ??
  (await call('POST', `/admin/agents/${agent.agentId}/rotate-credentials`)).data.clientSecret;

console.log(`Agent "${agent.name}" (${agent.agentId}) holds: contracts:read`);
printEnv({ AGENT_CLIENT_ID: agent.agentId, AGENT_CLIENT_SECRET: secret });
