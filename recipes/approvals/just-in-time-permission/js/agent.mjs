// An agent asks a person for a permission that it lacks, for one task.
//
//   node approvals/just-in-time-permission/js/agent.mjs
import { LumoAgent } from '@lumoauth/agent';

// Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
const agent = new LumoAgent();

// A task is the frame of the permission: the token works for this task only.
const task = await agent.jit.createTask({ name: 'Pay invoice INV-7741', type: 'finance' });
console.log(`task: ${task.taskId}`);

// The agent may read invoices. Approval is outside its capabilities, so a
// person decides. The call waits for the decision, for 5 minutes at most.
console.log('request: waiting for a person');
const request = await agent.jit.requestPermission(
  { type: 'invoices', actions: ['approve'], identifier: 'INV-7741' },
  { justification: 'The vendor Northwind Labs asked for payment of INV-7741.' },
);
console.log(`request: ${request.status}`);

if (request.status === 'approved') {
  // The token carries exactly the approved detail. Send it to the API that approves invoices.
  const token = await agent.jit.getToken(request.request_id);
  console.log(`token: ${token.slice(0, 12)}… valid for ${request.granted_ttl} seconds`);
}

// The end of the task ends the permission: LumoAuth revokes the token.
await agent.jit.completeTask();
console.log('task: completed');
