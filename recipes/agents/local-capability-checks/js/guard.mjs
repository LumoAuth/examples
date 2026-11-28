// The agent reads its capabilities once, then checks each tool without a
// network call.
//
//   node agents/local-capability-checks/js/guard.mjs
import { LumoAgent } from '@lumoauth/agent';
import { capabilityCovered } from '@lumoauth/mcp';

// Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
const agent = new LumoAgent();

// The only request of the program.
const capabilities = await agent.capabilities();
console.log(`capabilities: ${capabilities.join(', ')}`);

// The guard of a tool. capabilityCovered() matches as the server does:
// invoices:* covers invoices:refund.
function guarded(capability, tool) {
  return () => {
    if (!capabilityCovered(capability, capabilities)) throw new Error(`The agent lacks ${capability}.`);
    return tool();
  };
}

const tools = {
  refund_invoice: guarded('invoices:refund', () => 'refunded'),
  read_customer: guarded('customers:read', () => 'read'),
  delete_customer: guarded('customers:delete', () => 'deleted'),
};

for (const [name, tool] of Object.entries(tools)) {
  try {
    tool();
    console.log(`${name}: ran`);
  } catch {
    console.log(`${name}: refused`);
  }
}
