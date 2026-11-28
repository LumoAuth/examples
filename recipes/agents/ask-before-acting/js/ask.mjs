// Before each action, the agent asks LumoAuth whether it may do it.
//
//   node agents/ask-before-acting/js/ask.mjs
import { LumoAgent } from '@lumoauth/agent';

// Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
const agent = new LumoAgent();

const invoice = { invoice: 'INV-7741', amount: 120 };

for (const action of ['invoices:read', 'invoices:refund']) {
  // The context describes this one action. LumoAuth passes it to your rules.
  const answer = await agent.ask(action, invoice);
  console.log(`${action}: ${answer.allowed ? 'allowed' : 'denied'}, decided by ${answer.decided_by}`);
  console.log(`  reason: ${answer.reason}`);
  if (!answer.allowed) {
    // The agent stops here. It can show the reason to the person.
    console.log(`  audit ID: ${answer.audit_id}`);
  }
}
