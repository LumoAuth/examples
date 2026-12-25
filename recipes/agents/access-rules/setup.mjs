// Registers the agent of the recipe, "Stock counter", and prints its client
// ID and secret. Run it again at any time.
//
//   node agents/access-rules/setup.mjs
//
// The API key needs the scopes admin:agents:read and admin:agents:write.
import { call, list, printEnv } from '../../_lib/admin.mjs';

const name = 'Stock counter';

let agent = (await list('/admin/agents')).find((a) => a.name === name);
let secret;
if (agent) {
  // LumoAuth shows a secret once. A second run therefore makes a new secret,
  // and the old one stops working.
  secret = (await call('POST', `/admin/agents/${agent.agentId}/rotate-credentials`)).data.clientSecret;
} else {
  agent = (
    await call('POST', '/admin/agents', {
      name,
      description: 'Counts the stock of each warehouse.',
      identityType: 'client_secret',
      capabilities: ['stock:read'],
    })
  ).data;
  secret = agent.clientSecret;
}

console.log(`Agent "${name}" (${agent.agentId}) is ready.`);
printEnv({ LUMOAUTH_AGENT_CLIENT_ID: agent.agentId, LUMOAUTH_AGENT_CLIENT_SECRET: secret });
