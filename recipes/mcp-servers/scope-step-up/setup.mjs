// Creates what the recipe needs: the registration of the MCP server, and a
// public application for the MCP client. Run it again at any time.
//
//   node mcp-servers/scope-step-up/setup.mjs
//
// The API key needs the scopes admin:agents:read, admin:agents:write,
// admin:clients:read and admin:clients:write.
import { ensure, printEnv } from '../../_lib/admin.mjs';

// The resource URI is the exact address that clients connect to.
const resource = process.env.MCP_RESOURCE_URI ?? 'http://localhost:3000/mcp';

const server = await ensure('/admin/mcp/servers', (s) => s.resource_uri === resource, {
  name: 'Invoices',
  description: 'Reads and refunds invoices.',
  resource_uri: resource,
  endpoint_url: resource,
  scopes_supported: ['invoices:read', 'invoices:refund'],
  // The challenge and the metadata name only the basic scopes. A client asks
  // for invoices:refund when a tool needs it.
  basic_scopes: ['invoices:read'],
  // The MCP TypeScript SDK client of this recipe sends plain bearer tokens.
  require_dpop: false,
});

// The client is a public application: it has no secret and uses PKCE. Its
// list of scopes must hold every scope that it may ever ask for.
const redirectUri = process.env.MCP_CLIENT_REDIRECT_URI ?? 'http://localhost:8765/callback';
const client = await ensure('/admin/clients', (c) => c.name === 'Local MCP client', {
  name: 'Local MCP client',
  isConfidential: false,
  redirectUris: [redirectUri],
  scopes: ['openid', 'profile', 'email', 'offline_access', 'invoices:read', 'invoices:refund'],
});

console.log(`MCP server ${server.name} (${server.resource_uri}) and the application "${client.name}" are ready.`);
printEnv({ LUMOAUTH_MCP_SERVER_ID: server.server_id, MCP_CLIENT_ID: client.clientId });
