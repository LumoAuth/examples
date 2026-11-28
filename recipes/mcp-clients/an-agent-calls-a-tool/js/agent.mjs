// An agent gets a token for one MCP server and calls its tools.
//
//   node mcp-clients/an-agent-calls-a-tool/js/agent.mjs
//
// Start an MCP server first, in another terminal.
import { LumoAgent } from '@lumoauth/agent';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const mcpUrl = process.env.MCP_URL ?? 'http://localhost:3000/mcp';

// 1. Without a token, the server answers 401 and says where its metadata is.
const answer = await fetch(mcpUrl, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
});
console.log(`no token: ${answer.status} ${answer.headers.get('www-authenticate')}`);

// 2. The agent asks LumoAuth for a token for this server. The address is the
//    resource of the request, and it becomes the audience of the token.
//    Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
const agent = new LumoAgent();
const token = await agent.mcp.getToken(mcpUrl);
const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
console.log(`token: audience ${claims.aud}`);

// 3. The agent calls a tool with the token.
const client = new Client({ name: 'invoice-assistant', version: '1.0.0' });
await client.connect(
  new StreamableHTTPClientTransport(new URL(mcpUrl), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }),
);
const who = await client.callTool({ name: 'whoami', arguments: {} });
console.log(`whoami: ${who.content[0].text}`);

// 4. A refund needs a scope that the agent's capabilities do not cover.
const refund = await client.callTool({ name: 'refund', arguments: { invoiceId: 'INV-1001' } });
console.log(`refund: ${refund.isError ? 'refused: ' : ''}${refund.content[0].text}`);

await client.close();
