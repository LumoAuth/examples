// Registers the agent of this recipe. LumoAuth issues this agent only tokens
// that are bound to a DPoP key. Run it again at any time.
//
//   node agents/dpop-bound-agent-tokens/setup.mjs
//
// The API key needs the scopes admin:agents:read and admin:agents:write.
import { call, ensure, printEnv } from '../../_lib/admin.mjs';

const agent = await ensure('/admin/agents', (a) => a.name === 'Payout scheduler', {
  name: 'Payout scheduler',
  description: 'Reads approved payouts and schedules them at the bank.',
  identityType: 'client_secret',
  capabilities: ['payouts:read', 'payouts:schedule'],
  // A token request without a DPoP proof is refused for this agent.
  dpopBoundAccessTokens: true,
});

// LumoAuth shows a secret once, in the answer that creates it. On a second
// run the script therefore asks for a new secret, and the old one stops.
const secret =
  agent.clientSecret ??
  (await call('POST', `/admin/agents/${agent.agentId}/rotate-credentials`)).data.clientSecret;

console.log(`Agent "${agent.name}" is ready. Its client ID is its agent ID.`);
printEnv({ AGENT_CLIENT_ID: agent.agentId, AGENT_CLIENT_SECRET: secret });
