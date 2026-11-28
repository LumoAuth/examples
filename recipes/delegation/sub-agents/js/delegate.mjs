// A parent agent acts for a person, and hands part of the work to a
// sub-agent with fewer rights. The token of the sub-agent records the chain.
//
//   node delegation/sub-agents/js/delegate.mjs
import { DelegationModule } from '@lumoauth/backend';
import { LumoAgent } from '@lumoauth/agent';

// Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
const planner = new LumoAgent();
const finder = new LumoAgent({
  clientId: process.env.SUB_AGENT_CLIENT_ID,
  clientSecret: process.env.SUB_AGENT_CLIENT_SECRET,
});

// The parent acts for the person, with both scopes that the person allowed.
planner.delegation.setUserToken('jordan', process.env.USER_ACCESS_TOKEN);
await planner.delegation.exchange('jordan', ['calendar:read', 'calendar:write']);

// The sub-agent sends its own token to the parent. The parent passes on
// only the scope that the work needs.
const finderToken = await finder.getAccessToken();
const token = await planner.delegation.delegateToSubAgent('jordan', finderToken, ['calendar:read']);
console.log(`subject: ${DelegationModule.getSubject(token)} (the person)`);
// The actors, from the agent that acts now back to the first one.
console.log(`chain: ${DelegationModule.parseActorChain(token).join(', ')}`);

// More than the sub-agent may do, or more than the parent holds: LumoAuth refuses.
for (const scope of ['calendar:write', 'contacts:read']) {
  try {
    await planner.delegation.delegateToSubAgent('jordan', finderToken, [scope]);
    console.log(`${scope} for the sub-agent: granted`);
  } catch (error) {
    console.log(`${scope} for the sub-agent: refused (${error.code})`);
  }
}
