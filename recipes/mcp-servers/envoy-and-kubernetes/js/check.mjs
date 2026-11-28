// Calls the server through the gateway: without a token, with the token of an
// agent that holds invoices:read (and with headers that try to pass for the
// gateway), and with the token of an agent that does not hold it.
//
//   node mcp-servers/envoy-and-kubernetes/js/check.mjs
//
// Start the server, the check service and the gateway first.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const mcpUrl = process.env.MCP_URL ?? 'http://localhost:8080/mcp';
const lumoauthUrl = (process.env.LUMOAUTH_URL ?? 'https://app.lumoauth.dev').replace(/\/+$/, '');
const api = `${lumoauthUrl}/orgs/${process.env.LUMOAUTH_ORG_ID}/api/v1`;

const post = (headers = {}) =>
  fetch(mcpUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });

// 1. Without a token, the gateway answers 401 and says where the metadata is.
const answer = await post();
const challenge = answer.headers.get('www-authenticate');
console.log(`no token: ${answer.status} ${challenge}`);

// The gateway serves the metadata too. It names the resource of the tokens.
const metadataUrl = /resource_metadata="([^"]+)"/.exec(challenge)[1];
const { resource } = await (await fetch(metadataUrl)).json();

// A test token for an agent, from the Admin API. An agent that runs by itself
// asks the token endpoint with its own credential instead.
async function tokenFor(agentId) {
  const issued = await fetch(`${api}/admin/agents/${agentId}/token`, {
    method: 'POST',
    headers: { 'X-API-Key': process.env.LUMOAUTH_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ resource, expiresIn: 300 }),
  });
  return (await issued.json()).data.accessToken;
}

// 2. The reader passes the gateway. It also sends two headers that only the
//    gateway may set. The gateway removes them, so the server sees the truth.
const headers = {
  Authorization: `Bearer ${await tokenFor(process.env.MCP_AGENT_ID)}`,
  'X-LumoAuth-Actor': 'agent_agt_forged',
  'X-LumoAuth-Is-Jit': 'true',
};
const client = new Client({ name: 'recipe-check', version: '1.0.0' });
await client.connect(new StreamableHTTPClientTransport(new URL(mcpUrl), { requestInit: { headers } }));
console.log('invoice-reader: tools:', (await client.listTools()).tools.map((tool) => tool.name).join(', '));
console.log('invoice-reader: whoami:', (await client.callTool({ name: 'whoami' })).content[0].text);
await client.close();

// 3. The other agent holds invoices:refund only. The gateway refuses its token.
const refused = await post({ Authorization: `Bearer ${await tokenFor(process.env.MCP_OTHER_AGENT_ID)}` });
console.log(`refund-agent: ${refused.status} ${refused.headers.get('www-authenticate')}`);
