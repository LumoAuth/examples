// Registers the agent of the recipe, "Settlement runner", and prints its
// client ID and secret. Run it again at any time.
//
//   node agents/kill-switch/setup.mjs
//
// The API key needs the scopes admin:agents:read and admin:agents:write.
import { call, list, printEnv } from '../../_lib/admin.mjs';

const name = 'Settlement runner';
const capabilities = ['payments:settle'];

let agent = (await list('/admin/agents')).find((a) => a.name === name);
let secret;
if (agent) {
  // A run of the recipe can leave the agent suspended. Bring it back, then
  // make a new secret: LumoAuth shows a secret once.
  await call('POST', `/admin/agents/${agent.agentId}/enable`);
  secret = (await call('POST', `/admin/agents/${agent.agentId}/rotate-credentials`)).data.clientSecret;
} else {
  agent = (
    await call('POST', '/admin/agents', {
      name,
      description: 'Settles the open payments of each day.',
      identityType: 'client_secret',
      capabilities,
    })
  ).data;
  secret = agent.clientSecret;
}

console.log(`Agent "${name}" (${agent.agentId}) is active.`);
printEnv({ AGENT_ID: agent.agentId, AGENT_CLIENT_ID: agent.agentId, AGENT_CLIENT_SECRET: secret });
