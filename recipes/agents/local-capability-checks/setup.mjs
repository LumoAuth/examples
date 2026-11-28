// Registers the agent of the recipe, "Invoice clerk", with a wildcard
// capability and a plain one, and prints its client ID and secret. Run it
// again at any time.
//
//   node agents/local-capability-checks/setup.mjs
//
// The API key needs the scopes admin:agents:read and admin:agents:write.
import { call, list, printEnv } from '../../_lib/admin.mjs';

const name = 'Invoice clerk';
const capabilities = ['invoices:*', 'customers:read'];

let agent = (await list('/admin/agents')).find((a) => a.name === name);
let secret;
if (agent) {
  // LumoAuth shows a secret once. A second run therefore makes a new secret,
  // and the old one stops working.
  await call('PUT', `/admin/agents/${agent.agentId}/scopes`, { scopes: capabilities });
  secret = (await call('POST', `/admin/agents/${agent.agentId}/rotate-credentials`)).data.clientSecret;
} else {
  agent = (
    await call('POST', '/admin/agents', {
      name,
      description: 'Works on invoices. It may read customers.',
      identityType: 'client_secret',
      capabilities,
    })
  ).data;
  secret = agent.clientSecret;
}

console.log(`Agent "${name}" (${agent.agentId}) holds: ${capabilities.join(', ')}`);
printEnv({ AGENT_CLIENT_ID: agent.agentId, AGENT_CLIENT_SECRET: secret });
