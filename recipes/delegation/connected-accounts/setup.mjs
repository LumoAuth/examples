// Creates what the recipe needs: an agent that may act for people. The
// connection and the link are made in the browser. Run it again at any time.
//
//   node delegation/connected-accounts/setup.mjs
//
// The API key needs the scopes admin:agents:read and admin:agents:write.
import { call, ensure, printEnv } from '../../_lib/admin.mjs';

const agent = await ensure('/admin/agents', (a) => a.name === 'Repository assistant', {
  name: 'Repository assistant',
  description: 'Looks through the repositories of a person and prepares a weekly summary.',
  identityType: 'client_secret',
  capabilities: ['repositories:read'],
  // The switch "May act on behalf of users" of the portal. Without it, the
  // Token Vault gives the agent no token of a person.
  canActOnBehalfOfUsers: true,
});

// LumoAuth shows a secret once, in the answer that creates it. On a second
// run the script therefore asks for a new secret, and the old one stops.
const secret =
  agent.clientSecret ??
  (await call('POST', `/admin/agents/${agent.agentId}/rotate-credentials`)).data.clientSecret;

console.log(`The agent "${agent.name}" is ready.`);
printEnv({ AGENT_CLIENT_ID: agent.agentId, AGENT_CLIENT_SECRET: secret });
