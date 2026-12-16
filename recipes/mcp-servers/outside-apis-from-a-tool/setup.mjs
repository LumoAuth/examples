// Creates what the recipe needs: the registration of the MCP server, the
// agent that the server uses to reach the Token Vault, a test agent, and a
// public application for the MCP client. Run it again at any time.
//
//   node mcp-servers/outside-apis-from-a-tool/setup.mjs
//
// The API key needs the scopes admin:agents:read, admin:agents:write,
// admin:clients:read and admin:clients:write.
import { call, ensure, printEnv } from '../../_lib/admin.mjs';

// The resource URI is the exact address that clients connect to.
const resource = process.env.MCP_RESOURCE_URI ?? 'http://localhost:3004/mcp';

const server = await ensure('/admin/mcp/servers', (s) => s.resource_uri === resource, {
  name: 'Engineering',
  description: 'Reads the issues of the person who calls.',
  resource_uri: resource,
  endpoint_url: resource,
  scopes_supported: ['issues:read'],
  basic_scopes: ['issues:read'],
  // The clients of this recipe send plain bearer tokens.
  require_dpop: false,
});

// The Token Vault answers only to an agent. The MCP server signs in as this
// agent. It may act for users, so it may ask for the token of a person.
const serverAgent = await ensure('/admin/agents', (a) => a.name === 'engineering-mcp', {
  name: 'engineering-mcp',
  description: 'The Engineering MCP server. Fetches tokens for the linked accounts of the people who call its tools.',
  identityType: 'client_secret',
  capabilities: ['issues:read'],
  canActOnBehalfOfUsers: true,
});

// LumoAuth shows a secret once, in the answer that creates it. On a second
// run the script therefore asks for a new secret, and the old one stops.
const secret =
  serverAgent.clientSecret ??
  (await call('POST', `/admin/agents/${serverAgent.agentId}/rotate-credentials`)).data.clientSecret;

// An agent that calls the tool by itself, with nobody to act for.
const triageBot = await ensure('/admin/agents', (a) => a.name === 'triage-bot', {
  name: 'triage-bot',
  description: 'Sorts new issues. Acts for nobody.',
  identityType: 'client_secret',
  capabilities: ['issues:read'],
});

// The MCP client is a public application: it has no secret and uses PKCE.
const redirectUri = process.env.MCP_CLIENT_REDIRECT_URI ?? 'http://localhost:8765/callback';
const client = await ensure('/admin/clients', (c) => c.name === 'Engineering MCP client', {
  name: 'Engineering MCP client',
  isConfidential: false,
  redirectUris: [redirectUri],
  scopes: ['openid', 'profile', 'email', 'offline_access', 'issues:read'],
});

console.log(`MCP server ${server.name} (${server.resource_uri}), the agents ${serverAgent.name} and ${triageBot.name}, and the application "${client.name}" are ready.`);
printEnv({
  LUMOAUTH_MCP_SERVER_ID: server.server_id,
  AGENT_CLIENT_ID: serverAgent.agentId,
  AGENT_CLIENT_SECRET: secret,
  MCP_AGENT_ID: triageBot.agentId,
  MCP_CLIENT_ID: client.clientId,
});
