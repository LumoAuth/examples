// Registers the two agents of the recipe: a parent agent that may read and
// write a calendar, and a sub-agent that may only read it. Both may act for
// people. Run it again at any time.
//
//   node delegation/sub-agents/setup.mjs
//
// The API key needs the scopes admin:agents:read and admin:agents:write.
import { call, ensure, printEnv } from '../../_lib/admin.mjs';

async function agent(name, description, capabilities) {
  const found = await ensure('/admin/agents', (a) => a.name === name, {
    name,
    description,
    identityType: 'client_secret',
    capabilities,
    // The switch "May act on behalf of users" of the portal. LumoAuth checks
    // it for every agent in a chain, also for the sub-agent.
    canActOnBehalfOfUsers: true,
  });
  // LumoAuth shows a secret once. A second run therefore asks for a new
  // secret, and the old one stops.
  const secret =
    found.clientSecret ??
    (await call('POST', `/admin/agents/${found.agentId}/rotate-credentials`)).data.clientSecret;
  return { id: found.agentId, secret };
}

const planner = await agent('Meeting planner', 'Plans meetings for a person, and hands parts of the work to other agents.', [
  'calendar:read',
  'calendar:write',
]);
const finder = await agent('Room finder', 'Looks for free time and free rooms. It never changes a calendar.', [
  'calendar:read',
  'contacts:read',
]);

console.log('The agents "Meeting planner" and "Room finder" are ready.');
printEnv({
  AGENT_CLIENT_ID: planner.id,
  AGENT_CLIENT_SECRET: planner.secret,
  SUB_AGENT_CLIENT_ID: finder.id,
  SUB_AGENT_CLIENT_SECRET: finder.secret,
});
