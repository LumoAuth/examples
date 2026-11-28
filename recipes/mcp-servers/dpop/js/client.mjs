// An agent that holds a DPoP key. It gets a token that is bound to the key,
// and sends a new proof with each request to the MCP server.
//
//   node mcp-servers/dpop/js/client.mjs
//
// Start the server first, in another terminal.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { DpopProofSigner, LumoAgent, fetchWithDpop } from '@lumoauth/agent';

const mcpUrl = process.env.MCP_URL ?? 'http://localhost:3003/mcp';
const listTools = {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
};

// 1. Without a token, the challenge names the DPoP scheme and the algorithms.
const answer = await fetch(mcpUrl, listTools);
console.log(`no token: ${answer.status} ${answer.headers.get('www-authenticate')}`);

// 2. The agent makes a key. A real agent keeps the key in its secret store
//    (signer.privateKeyPem). LumoAgent reads AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
const signer = DpopProofSigner.generate();
const agent = new LumoAgent({ dpop: signer });

// The token request carries a proof, so LumoAuth binds the token to the key.
const { accessToken, tokenType } = await agent.mcp.getTokenDetailed(mcpUrl);
const claims = JSON.parse(Buffer.from(accessToken.split('.')[1], 'base64url'));
console.log(`token: type ${tokenType}, bound to the key of the agent: ${claims.cnf.jkt === signer.thumbprint ? 'yes' : 'no'}`);

// 3. fetchWithDpop adds "Authorization: DPoP <token>" and a new proof to each request.
const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
  fetch: (url, init) => fetchWithDpop(fetch, String(url), init, signer, { accessToken }),
});
const client = new Client({ name: 'payments-agent', version: '1.0.0' });
await client.connect(transport);
const who = await client.callTool({ name: 'whoami' });
console.log('whoami:', who.content[0].text);
await client.close();

// 4. The same token without a proof, as somebody who copied it would send it.
const copied = await fetch(mcpUrl, { ...listTools, headers: { ...listTools.headers, Authorization: `Bearer ${accessToken}` } });
console.log(`copied token: ${copied.status} ${copied.headers.get('www-authenticate')}`);
