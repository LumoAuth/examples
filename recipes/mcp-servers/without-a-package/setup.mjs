// Creates what the recipe needs: the registration of the MCP server, and an
// agent that may read invoices. Run it again at any time.
//
//   node mcp-servers/without-a-package/setup.mjs
//
// The API key needs the scopes admin:agents:read and admin:agents:write.
import { ensure, printEnv } from '../../_lib/admin.mjs';

// The resource URI is the exact address that clients connect to.
const resource = process.env.MCP_RESOURCE_URI ?? 'http://localhost:3000/mcp';

const server = await ensure('/admin/mcp/servers', (s) => s.resource_uri === resource, {
  name: 'Invoices',
  description: 'Reads and refunds invoices.',
  resource_uri: resource,
  endpoint_url: resource,
  scopes_supported: ['invoices:read', 'invoices:refund'],
  // A client asks for the basic scopes first. The challenge names only these.
  basic_scopes: ['invoices:read'],
  // The test client of this recipe sends plain bearer tokens.
  require_dpop: false,
});

// The agent holds invoices:read and not invoices:refund.
const agent = await ensure('/admin/agents', (a) => a.name === 'invoice-reader', {
  name: 'invoice-reader',
  description: 'Reads invoices through the Invoices MCP server.',
  capabilities: ['invoices:read'],
});

console.log(`MCP server ${server.name} (${server.resource_uri}) and agent ${agent.name} are ready.`);
printEnv({ LUMOAUTH_MCP_SERVER_ID: server.server_id, MCP_AGENT_ID: agent.agentId });
