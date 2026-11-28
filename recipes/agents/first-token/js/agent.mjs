// An agent gets a token with its client ID and secret, and reads its own
// identity.
//
//   node agents/first-token/js/agent.mjs
import { LumoAgent } from '@lumoauth/agent';

// Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
const agent = new LumoAgent();

// The agent asks for no scope, so the token carries all of its capabilities.
await agent.authenticate();
console.log(`token scope: ${agent.tokenScopes.join(' ')}`);

// The agent asks who it is, with its own token.
const me = await agent.getCurrentAgent();
console.log(`agent: ${me.identity.agent_id} (${me.identity.status}) in ${me.identity.tenant}`);
console.log(`capabilities: ${me.capabilities.join(' ')}`);

// The budget holds the limits of the agent and its usage. An agent stops
// here when a limit is reached, because the next call would get 429.
const budget = await agent.budget();
console.log(`budget spent: ${budget.exhausted ? 'yes' : 'no'}`);
