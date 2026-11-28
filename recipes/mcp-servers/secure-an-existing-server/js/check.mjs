// Calls the proxy three ways: without a token, with the token of an agent
// that holds invoices:read, and with the token of an agent that does not.
//
//   node mcp-servers/secure-an-existing-server/js/check.mjs
//
// Start the proxy first, in another terminal.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const mcpUrl = process.env.MCP_URL ?? 'http://localhost:3000/mcp';
const lumoauthUrl = (process.env.LUMOAUTH_URL ?? 'https://app.lumoauth.dev').replace(/\/+$/, '');
const api = `${lumoauthUrl}/orgs/${process.env.LUMOAUTH_ORG_ID}/api/v1`;

const post = (headers = {}) =>
  fetch(mcpUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });

// 1. Without a token, the proxy answers 401 and says where its metadata is.
const answer = await post();
const challenge = answer.headers.get('www-authenticate');
console.log(`no token: ${answer.status} ${challenge}`);

// The metadata names the resource. A token must be issued for exactly that resource.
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

// 2. The reader passes the proxy and reaches the server behind it.
const client = new Client({ name: 'recipe-check', version: '1.0.0' });
const authorization = { Authorization: `Bearer ${await tokenFor(process.env.MCP_AGENT_ID)}` };
await client.connect(new StreamableHTTPClientTransport(new URL(mcpUrl), { requestInit: { headers: authorization } }));
const { tools } = await client.listTools();
console.log('invoice-reader: tools:', tools.map((tool) => tool.name).join(', '));
const result = await client.callTool({ name: 'list_invoices' });
console.log('invoice-reader: list_invoices:', JSON.parse(result.content[0].text).length, 'invoices');
await client.close();

// 3. The other agent holds invoices:refund only. The proxy refuses its token.
const refused = await post({ Authorization: `Bearer ${await tokenFor(process.env.MCP_OTHER_AGENT_ID)}` });
console.log(`refund-agent: ${refused.status} ${refused.headers.get('www-authenticate')}`);
