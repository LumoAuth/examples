// Creates what the recipe needs: the registration of the MCP server, and two
// agents for the test client. Run it again at any time.
//
//   node mcp-servers/envoy-and-kubernetes/setup.mjs
//
// The API key needs the scopes admin:agents:read and admin:agents:write.
import { ensure, printEnv } from '../../_lib/admin.mjs';

// The resource URI is the address of the gateway, not of the server behind it.
const resource = process.env.MCP_RESOURCE_URI ?? 'http://localhost:8080/mcp';

const server = await ensure('/admin/mcp/servers', (s) => s.resource_uri === resource, {
  name: 'Invoices (gateway)',
  description: 'Reads and refunds invoices.',
  resource_uri: resource,
  endpoint_url: resource,
  scopes_supported: ['invoices:read', 'invoices:refund'],
  // A client asks for the basic scopes first. The challenge names only these.
  basic_scopes: ['invoices:read'],
  // The test client of this recipe sends plain bearer tokens.
  require_dpop: false,
});

const agent = (name, description, capabilities) =>
  ensure('/admin/agents', (a) => a.name === name, { name, description, capabilities });

// The gateway asks for invoices:read on every request. One agent holds it, and one does not.
const reader = await agent('invoice-reader', 'Reads invoices through the Invoices MCP server.', ['invoices:read']);
const refunder = await agent('refund-agent', 'Refunds invoices, and reads none.', ['invoices:refund']);

console.log(`MCP server ${server.name} (${server.resource_uri}) and two agents are ready.`);
printEnv({ LUMOAUTH_MCP_SERVER_ID: server.server_id, MCP_AGENT_ID: reader.agentId, MCP_OTHER_AGENT_ID: refunder.agentId });
