// Creates what the recipe needs: an MCP server, the server's own application,
// an agent, and a grant for one tool. Run it again at any time.
//
//   node agents/fine-grained-tool-access/setup.mjs
//
// The API key needs the scopes admin:agents:read, admin:agents:write,
// admin:clients:read and admin:clients:write.
import { call, ensure, list, printEnv } from '../../_lib/admin.mjs';

// 1. The application of the MCP server itself. The server asks LumoAuth with
//    a token of this application, never with the token of its caller.
const appName = 'Billing MCP server';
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

// 2. The MCP server. Only the application above may ask about its tools.
const resourceUri = 'https://billing-mcp.example.com/mcp';
const server = await ensure('/admin/mcp/servers', (s) => s.resource_uri === resourceUri, {
  name: 'Billing tools',
  resource_uri: resourceUri,
  scopes_supported: ['mcp:read', 'mcp:write'],
  tool_authorizer_client_ids: [app.clientId],
});

// 3. The agent that calls the MCP server.
const agent = await ensure('/admin/agents', (a) => a.name === 'Refund desk agent', {
  name: 'Refund desk agent',
  description: 'Refunds invoices through the billing MCP server.',
  identityType: 'client_secret',
});

// 4. The grant: this agent may call one tool of this server. LumoAuth stores
//    it as the relationship mcp_tool:<server>/refund_invoice#invoke@agent:<agent>.
//    To allow every tool of the server, send { all_tools: true } instead.
await call('PUT', `/admin/mcp/servers/${server.server_id}/grants/${agent.agentId}`, { tools: ['refund_invoice'] });

console.log(`Agent ${agent.agentId} may call refund_invoice on MCP server ${server.server_id}.`);
printEnv({
  MCP_SERVER_ID: server.server_id,
  LUMOAUTH_MCP_CLIENT_ID: app.clientId,
  LUMOAUTH_MCP_CLIENT_SECRET: secret,
  AGENT_ID: agent.agentId,
});
