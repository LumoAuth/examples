// An agent gets a just-in-time token for one invoice, and calls the invoice
// API with it: for that invoice, for another one, and after its task ends.
//
//   node approvals/check-a-jit-token/js/agent.mjs
import { LumoAgent } from '@lumoauth/agent';

const apiUrl = process.env.INVOICE_API_URL ?? 'http://localhost:3000';

// Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
const agent = new LumoAgent();
await agent.jit.createTask({ name: 'Pay invoice INV-7741', type: 'finance' });

// A person decides. The call waits for the decision, for 5 minutes at most.
console.log('request: waiting for a person');
const request = await agent.jit.requestPermission(
  { type: 'invoices', actions: ['approve'], identifier: 'INV-7741' },
  { justification: 'The vendor Northwind Labs asked for payment of INV-7741.' },
);
console.log(`request: ${request.status}`);
if (request.status !== 'approved') {
  await agent.jit.completeTask();
  process.exit(1);
}
const token = await agent.jit.getToken(request.request_id);

async function approve(invoice) {
  const answer = await fetch(`${apiUrl}/invoices/${invoice}/approve`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  const body = await answer.json();
  console.log(`${invoice}: ${answer.status} ${body.status ?? body.error}`);
  const hint = answer.headers.get('Insufficient-Authorization-Details');
  if (hint) console.log(`  ask for: ${Buffer.from(hint, 'base64').toString()}`);
}

await approve('INV-7741'); // the invoice that the person approved
await approve('INV-7742'); // another invoice

// The end of the task ends the permission: LumoAuth revokes the token.
await agent.jit.completeTask();
console.log('task: completed');
await approve('INV-7741');
