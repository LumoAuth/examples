// The agent works in a loop. Before each step it asks LumoAuth, so it stops
// within one step when an administrator suspends it.
//
//   node agents/kill-switch/js/loop.mjs
import { setTimeout as sleep } from 'node:timers/promises';
import { LumoAgent } from '@lumoauth/agent';

// Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
const agent = new LumoAgent();

for (let step = 1; ; step++) {
  try {
    // The agent got its token once, at the first step. The token stays valid
    // for about an hour, but LumoAuth checks the agent on every request.
    const answer = await agent.ask('payments:settle', { batch: step });
    console.log(`step ${step}: ${answer.allowed ? 'allowed' : 'denied'}`);
  } catch (error) {
    console.log(`step ${step}: refused with ${error.statusCode} (${error.message})`);
    console.log('The agent stops.');
    break;
  }
  await sleep(2000);
}
