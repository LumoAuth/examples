// Creates what the recipe needs: an MCP server that requires DPoP, and an
// agent with a client ID and secret. Run it again at any time.
//
//   node mcp-servers/dpop/setup.mjs
//
// The API key needs the scopes admin:agents:read and admin:agents:write.
import { call, ensure, printEnv } from '../../_lib/admin.mjs';

// A server with its own address: the DPoP switch belongs to the registration.
const resource = process.env.MCP_RESOURCE_URI ?? 'http://localhost:3003/mcp';

const server = await ensure('/admin/mcp/servers', (s) => s.resource_uri === resource, {
  name: 'Payments',
  description: 'Reads payments. Accepts only tokens that are bound to a key.',
  resource_uri: resource,
  endpoint_url: resource,
  scopes_supported: ['payments:read'],
  basic_scopes: ['payments:read'],
  // LumoAuth then issues only bound tokens for this server.
  require_dpop: true,
});

const agent = await ensure('/admin/agents', (a) => a.name === 'payments-agent', {
  name: 'payments-agent',
  description: 'Reads payments through the Payments MCP server.',
  identityType: 'client_secret',
  capabilities: ['payments:read'],
});

// LumoAuth shows a secret once, in the answer that creates it. On a second
// run the script therefore asks for a new secret, and the old one stops.
const secret =
  agent.clientSecret ??
  (await call('POST', `/admin/agents/${agent.agentId}/rotate-credentials`)).data.clientSecret;

console.log(`MCP server ${server.name} (${server.resource_uri}, DPoP required) and agent ${agent.name} are ready.`);
printEnv({ LUMOAUTH_MCP_SERVER_ID: server.server_id, AGENT_CLIENT_ID: agent.agentId, AGENT_CLIENT_SECRET: secret });
