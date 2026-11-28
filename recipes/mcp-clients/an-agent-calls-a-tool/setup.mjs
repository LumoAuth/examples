// Creates what the recipe needs: the registration of the MCP server, and an
// agent with a client secret that may read invoices. Run it again at any time.
//
//   node mcp-clients/an-agent-calls-a-tool/setup.mjs
//
// The API key needs the scopes admin:agents:read and admin:agents:write.
import { call, ensure, printEnv } from '../../_lib/admin.mjs';

// The resource URI is the exact address that clients connect to.
const resource = process.env.MCP_RESOURCE_URI ?? 'http://localhost:3000/mcp';

const server = await ensure('/admin/mcp/servers', (s) => s.resource_uri === resource, {
  name: 'Invoices',
  description: 'Reads and refunds invoices.',
  resource_uri: resource,
  endpoint_url: resource,
  scopes_supported: ['invoices:read', 'invoices:refund'],
  basic_scopes: ['invoices:read'],
  // The agents of this recipe send plain bearer tokens.
  require_dpop: false,
});

// The agent may read invoices. A refund is outside its capabilities.
const agent = await ensure('/admin/agents', (a) => a.name === 'invoice-assistant', {
  name: 'invoice-assistant',
  description: 'Answers questions about invoices through the Invoices MCP server.',
  identityType: 'client_secret',
  capabilities: ['invoices:read'],
});

// LumoAuth shows a secret once, in the answer that creates it. On a second
// run the script therefore asks for a new secret, and the old one stops.
const secret =
  agent.clientSecret ??
  (await call('POST', `/admin/agents/${agent.agentId}/rotate-credentials`)).data.clientSecret;

console.log(`MCP server ${server.name} (${server.resource_uri}) and agent ${agent.name} are ready.`);
printEnv({ AGENT_CLIENT_ID: agent.agentId, AGENT_CLIENT_SECRET: secret });
