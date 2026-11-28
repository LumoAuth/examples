// The MCP server asks LumoAuth whether one agent may run one tool.
//
//   node agents/fine-grained-tool-access/js/authorize.mjs
import { LumoAgent } from '@lumoauth/agent';

// The application of the MCP server itself. LumoAgent gets a client
// credentials token for it and renews it. Reads LUMOAUTH_URL and LUMOAUTH_ORG_ID.
const server = new LumoAgent({
  clientId: process.env.LUMOAUTH_MCP_CLIENT_ID,
  clientSecret: process.env.LUMOAUTH_MCP_CLIENT_SECRET,
  scopes: ['mcp:authorize'],
});

// In a real MCP server, the caller is the `sub` claim of the token that the
// server verified: agent_<agent ID> for an agent.
const caller = { type: 'agent', id: process.env.AGENT_ID };

for (const tool of ['refund_invoice', 'delete_invoice']) {
  // A refusal is an answer, not an error.
  const decision = await server.mcp.authorizeTool({ serverId: process.env.MCP_SERVER_ID, subject: caller, tool });
  console.log(`${tool}: ${decision.allowed ? 'allowed' : 'denied'}`);
}
