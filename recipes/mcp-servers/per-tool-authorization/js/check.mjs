// Two agents ask the server for its tools and try a refund.
//
//   node mcp-servers/per-tool-authorization/js/check.mjs
//
// Start the server first, in another terminal.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const mcpUrl = process.env.MCP_URL ?? 'http://localhost:3002/mcp';
const lumoauthUrl = (process.env.LUMOAUTH_URL ?? 'https://app.lumoauth.dev').replace(/\/+$/, '');
const api = `${lumoauthUrl}/orgs/${process.env.LUMOAUTH_ORG_ID}/api/v1`;

// A test token for an agent, from the Admin API. An agent that runs by itself
// asks the token endpoint with its own credential instead.
async function tokenFor(agentId) {
  const issued = await fetch(`${api}/admin/agents/${agentId}/token`, {
    method: 'POST',
    headers: { 'X-API-Key': process.env.LUMOAUTH_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ resource: mcpUrl, expiresIn: 300 }),
  });
  return (await issued.json()).data.accessToken;
}

for (const [name, agentId] of [
  ['invoice-reader', process.env.MCP_AGENT_ID],
  ['refund-agent', process.env.MCP_OTHER_AGENT_ID],
]) {
  const client = new Client({ name: 'recipe-check', version: '1.0.0' });
  const headers = { Authorization: `Bearer ${await tokenFor(agentId)}` };
  await client.connect(new StreamableHTTPClientTransport(new URL(mcpUrl), { requestInit: { headers } }));

  // Each agent receives its own list.
  const { tools } = await client.listTools();
  console.log(`${name}: tools: ${tools.map((tool) => tool.name).sort().join(', ')}`);

  // A call to a tool outside the list is refused too.
  const refund = await client.callTool({ name: 'refund', arguments: { invoice_id: 'INV-1001' } });
  console.log(`${name}: refund: ${refund.isError ? 'refused' : refund.content[0].text}`);
  await client.close();
}
