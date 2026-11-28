// Creates what the recipe needs: the registration of the MCP server, an agent
// that may read invoices, and a user who owns the agent. Run it again at any time.
//
//   node mcp-servers/tools-that-need-approval/setup.mjs
//
// The API key needs the scopes admin:agents:read, admin:agents:write and
// admin:users:write.
import { randomBytes } from 'node:crypto';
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
  // The agent of this recipe sends plain bearer tokens.
  require_dpop: false,
});

const agent = await ensure('/admin/agents', (a) => a.name === 'refund-desk-agent', {
  name: 'refund-desk-agent',
  description: 'Reads invoices, and asks a person before it refunds one.',
  identityType: 'client_secret',
  // The agent may read invoices. A refund is outside its capabilities, so a
  // person decides each request.
  capabilities: ['invoices:read'],
});

// LumoAuth shows a secret once, in the answer that creates it. On a second
// run the script therefore asks for a new secret, and the old one stops.
const secret =
  agent.clientSecret ??
  (await call('POST', `/admin/agents/${agent.agentId}/rotate-credentials`)).data.clientSecret;

// The owner of an agent cannot decide its requests, and the agent belongs to
// the person who created it: you. Give it to another person, so that you can
// approve in the portal.
const owner = await ensure('/admin/users', (u) => u.email === 'maya.chen@example.com', {
  email: 'maya.chen@example.com',
  name: 'Maya Chen',
  // The recipe never signs in as this user, so nobody needs the password.
  password: `${randomBytes(18).toString('base64url')}#Aa1`,
  emailVerified: true,
});
await call('PATCH', `/admin/agents/${agent.agentId}`, { ownerId: owner.id });

console.log(`MCP server ${server.name} (${server.resource_uri}) and agent ${agent.name} are ready. The owner of the agent is ${owner.email}.`);
printEnv({ LUMOAUTH_MCP_SERVER_ID: server.server_id, AGENT_CLIENT_ID: agent.agentId, AGENT_CLIENT_SECRET: secret });
