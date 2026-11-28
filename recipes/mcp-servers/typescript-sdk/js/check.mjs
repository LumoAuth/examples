// Calls the server three ways: without a token, with the token of an agent,
// and for a tool that the token does not cover.
//
//   node mcp-servers/typescript-sdk/js/check.mjs
//
// Start the server first, in another terminal.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const mcpUrl = process.env.MCP_URL ?? 'http://localhost:3000/mcp';
const lumoauthUrl = (process.env.LUMOAUTH_URL ?? 'https://app.lumoauth.dev').replace(/\/+$/, '');
const api = `${lumoauthUrl}/orgs/${process.env.LUMOAUTH_ORG_ID}/api/v1`;

// 1. Without a token, the server answers 401 and says where its metadata is.
const answer = await fetch(mcpUrl, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
});
const challenge = answer.headers.get('www-authenticate');
console.log(`no token: ${answer.status} ${challenge}`);

// The metadata names the resource. A token must be issued for exactly that resource.
const metadataUrl = /resource_metadata="([^"]+)"/.exec(challenge)[1];
const { resource } = await (await fetch(metadataUrl)).json();

// 2. Get a test token for the agent from the Admin API. An agent that runs by
//    itself asks the token endpoint with its own credential instead.
const issued = await fetch(`${api}/admin/agents/${process.env.MCP_AGENT_ID}/token`, {
  method: 'POST',
  headers: { 'X-API-Key': process.env.LUMOAUTH_API_KEY, 'Content-Type': 'application/json' },
  body: JSON.stringify({ resource, expiresIn: 300 }),
});
const token = (await issued.json()).data.accessToken;

const client = new Client({ name: 'recipe-check', version: '1.0.0' });
await client.connect(
  new StreamableHTTPClientTransport(new URL(mcpUrl), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }),
);

const { tools } = await client.listTools();
console.log('tools:', tools.map((tool) => tool.name).sort().join(', '));
const who = await client.callTool({ name: 'whoami' });
console.log('whoami:', who.content[0].text);

// 3. The agent holds invoices:read only, so the server refuses the refund.
const refund = await client.callTool({ name: 'refund', arguments: { invoiceId: 'INV-1001' } });
console.log(refund.isError ? 'refund: refused:' : 'refund:', refund.content[0].text);

await client.close();
