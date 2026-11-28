// The agent reports what each model call used, and stops when its budget
// is spent.
//
//   node agents/budgets/js/budget.mjs
import { LumoAgent, LumoAuthRateLimitError } from '@lumoauth/agent';

// Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
const agent = new LumoAgent();

let budget = await agent.budget();
console.log(`before: ${budget.tokens_used_today} of ${budget.max_tokens_per_day} tokens used today`);

for (let call = 1; !budget.exhausted; call++) {
  // The model call is here. LumoAuth does not see it, so the agent reports
  // the tokens and the cost that the model provider returned.
  ({ budget } = await agent.reportUsage({ tokens: 2000, costUsd: 0.01 }));
  console.log(`model call ${call}: 2000 tokens reported, ${budget.tokens_used_today} of ${budget.max_tokens_per_day} used`);
}
console.log('the budget is spent, so the agent stops');

// An agent that goes on is refused by the server: 429 with budget_exceeded.
try {
  await agent.ask('reports:read');
} catch (error) {
  if (!(error instanceof LumoAuthRateLimitError) || error.body?.error !== 'budget_exceeded') throw error;
  console.log(`ask reports:read: refused with budget_exceeded, retry after ${error.retryAfter} seconds`);
}
