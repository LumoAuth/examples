// Before a wire transfer, the agent asks a person on their phone and waits.
//
//   node approvals/push-approval/js/agent.mjs
import { LumoAgent, LumoAuthApprovalNotDeliveredError } from '@lumoauth/agent';

// Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
const agent = new LumoAgent();
const approver = process.env.APPROVER_EMAIL;

console.log(`asking ${approver} on the phone`);
let status;
try {
  // The call waits until the person answers, for 90 seconds at most.
  const approval = await agent.approvals.require({
    taskId: 'wire-INV-7741',
    reason: 'Wire 4,500 USD to Northwind Labs for INV-7741',
    impact: 'high',
    onBehalfOf: approver,
    // The phone shows each entry as a row.
    meta: { amount: '4,500 USD', vendor: 'Northwind Labs', invoice: 'INV-7741' },
  });
  // "pending" after the wait means that nobody answered in time.
  status = approval.status;
} catch (error) {
  if (!(error instanceof LumoAuthApprovalNotDeliveredError)) throw error;
  // The person has no phone with the LumoAuth app. Nothing waits for an answer.
  status = `not delivered (${error.reason})`;
}
console.log(`approval: ${status}`);

// Only "approved" lets the agent act. Every other answer stops it.
console.log(status === 'approved' ? 'wire: sent' : 'wire: not sent');
