// Creates what the recipe needs: the application of the MCP server itself,
// the registration of the server, two agents, and their grants. Run it again
// at any time.
//
//   node mcp-servers/per-tool-authorization/setup.mjs
//
// The API key needs the scopes admin:agents:read, admin:agents:write,
// admin:clients:read and admin:clients:write.
import { call, ensure, list, printEnv } from '../../_lib/admin.mjs';

// 1. The application of the MCP server itself. The server asks LumoAuth with
//    a token of this application, never with the token of its caller.
const appName = 'Invoices MCP server';
let app = (await list('/admin/clients')).find((c) => c.name === appName);
let secret;
if (app) {
  // LumoAuth shows a secret once. A second run therefore makes a new secret,
  // and the old one stops working.
  secret = (await call('POST', `/admin/clients/${app.clientId}/rotate-secret`)).data.secret;
} else {
  app = (
    await call('POST', '/admin/clients', {
      name: appName,
      grantTypes: ['client_credentials'],
      scopes: ['mcp:authorize'],
      isConfidential: true,
    })
  ).data;
  secret = app.secret;
}

// 2. The MCP server. Only the application above may ask about its tools. The
//    Admin API takes this list at registration, so the recipe registers its
//    own server, at its own address.
const resource = process.env.MCP_RESOURCE_URI ?? 'http://localhost:3002/mcp';
const server = await ensure('/admin/mcp/servers', (s) => s.resource_uri === resource, {
  name: 'Invoices (rules for each tool)',
  description: 'Reads and refunds invoices. LumoAuth decides for each tool.',
  resource_uri: resource,
  endpoint_url: resource,
  scopes_supported: ['invoices:read', 'invoices:refund'],
  basic_scopes: ['invoices:read'],
  tool_authorizer_client_ids: [app.clientId],
  // The test client of this recipe sends plain bearer tokens.
  require_dpop: false,
});

// 3. Two agents. A capability lets an agent get a token for the server. It
//    does not grant a tool.
const agent = (name, description, capabilities) =>
  ensure('/admin/agents', (a) => a.name === name, { name, description, capabilities });
const reader = await agent('invoice-reader', 'Reads invoices through the Invoices MCP server.', ['invoices:read']);
const refunder = await agent('refund-agent', 'Refunds invoices, and reads none.', ['invoices:refund']);

// 4. The grants. Every tool is denied until a grant allows it. LumoAuth stores
//    a grant as a relationship: mcp_tool:<server>/<tool>#invoke@agent:<agent>.
await call('PUT', `/admin/mcp/servers/${server.server_id}/grants/${reader.agentId}`, { tools: ['list_invoices'] });
await call('PUT', `/admin/mcp/servers/${server.server_id}/grants/${refunder.agentId}`, { tools: ['list_invoices', 'refund'] });

console.log(`MCP server ${server.server_id}: invoice-reader may call list_invoices, refund-agent may call list_invoices and refund.`);
printEnv({
  LUMOAUTH_MCP_SERVER_ID: server.server_id,
  LUMOAUTH_MCP_CLIENT_ID: app.clientId,
  LUMOAUTH_MCP_CLIENT_SECRET: secret,
  MCP_AGENT_ID: reader.agentId,
  MCP_OTHER_AGENT_ID: refunder.agentId,
});
