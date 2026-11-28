// Registers the agent of this recipe, "Expense report agent", and lets it act,
// so that the audit log has rows to read. The agent gets a token, asks for a
// capability that it holds, and asks for one that it does not hold. Run it
// again at any time.
//
//   node agents/audit-trail/setup.mjs
//
// The API key needs the scopes admin:agents:read and admin:agents:write.
import { LumoAgent } from '@lumoauth/agent';
import { call, ensure, printEnv } from '../../_lib/admin.mjs';

// The recipe reads the rows from this moment on.
const since = new Date(Date.now() - 1000).toISOString();

const agent = await ensure('/admin/agents', (a) => a.name === 'Expense report agent', {
  name: 'Expense report agent',
  description: 'Reads expense reports and prepares them for approval. It may not approve them.',
  identityType: 'client_secret',
  capabilities: ['expenses:read'],
});

// LumoAuth shows a secret once, in the answer that creates it. On a second
// run the script therefore asks for a new secret, and the old one stops.
const secret =
  agent.clientSecret ??
  (await call('POST', `/admin/agents/${agent.agentId}/rotate-credentials`)).data.clientSecret;

// The agent acts with its own credentials. LumoAuth writes a row for the
// token and for the refusal. An allowed question writes no row.
const expenseReportAgent = new LumoAgent({ clientId: agent.agentId, clientSecret: secret });
for (const action of ['expenses:read', 'expenses:approve']) {
  const answer = await expenseReportAgent.ask(action, { report: 'EXP-2291', amount: 640 });
  console.log(`The agent asked for ${action}: ${answer.allowed ? 'allowed' : 'denied'}`);
}

printEnv({ AGENT_ID: agent.agentId, SINCE: since });
