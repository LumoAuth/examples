// Registers the agent of the recipe, "Research summarizer", with a budget of
// 5,000 model tokens for each day, and prints its client ID and secret.
//
//   node agents/budgets/setup.mjs
//
// Run it again to start with an unused budget: the script deletes the agent
// and registers it again, because usage cannot be set back.
// The API key needs the scopes admin:agents:read and admin:agents:write.
import { call, list, printEnv } from '../../_lib/admin.mjs';

const name = 'Research summarizer';

for (const old of (await list('/admin/agents')).filter((a) => a.name === name)) {
  await call('DELETE', `/admin/agents/${old.agentId}`);
}

const agent = (
  await call('POST', '/admin/agents', {
    name,
    description: 'Reads reports and writes summaries with a language model.',
    identityType: 'client_secret',
    capabilities: ['reports:read'],
    // Usage counts in UTC windows. Other keys limit calls and cost, for each
    // hour, day and month.
    budgetPolicy: { max_tokens_per_day: 5000 },
  })
).data;

console.log(`Agent "${name}" (${agent.agentId}) has the budget ${JSON.stringify(agent.budgetPolicy)}`);
printEnv({ AGENT_CLIENT_ID: agent.agentId, AGENT_CLIENT_SECRET: agent.clientSecret });
