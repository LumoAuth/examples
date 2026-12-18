// Calls the server three ways: without a token, as an agent that acts for
// nobody, and as a person who signs in.
//
//   node mcp-servers/outside-apis-from-a-tool/js/check.mjs
//
// Start the server first, in another terminal. The program prints an
// address. Open it in a browser, sign in and approve.
import { randomBytes } from 'node:crypto';
import http from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { UnauthorizedError } from '@modelcontextprotocol/sdk/client/auth.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const mcpUrl = process.env.MCP_URL ?? 'http://localhost:3004/mcp';
const redirectUri = process.env.MCP_CLIENT_REDIRECT_URI ?? 'http://localhost:8765/callback';
const lumoauthUrl = (process.env.LUMOAUTH_URL ?? 'https://app.lumoauth.dev').replace(/\/+$/, '');
const api = `${lumoauthUrl}/orgs/${process.env.LUMOAUTH_ORG_ID}/api/v1`;

// 1. Without a token, the server answers 401 and says where its metadata is.
const answer = await fetch(mcpUrl, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
});
console.log(`no token: ${answer.status} ${answer.headers.get('www-authenticate')}`);

// 2. A test token of the agent triage-bot, from the Admin API. The agent acts
//    for nobody, so the tool is not for it.
const issued = await fetch(`${api}/admin/agents/${process.env.MCP_AGENT_ID}/token`, {
  method: 'POST',
  headers: { 'X-API-Key': process.env.LUMOAUTH_API_KEY, 'Content-Type': 'application/json' },
  body: JSON.stringify({ resource: mcpUrl, expiresIn: 300 }),
});
const agentToken = (await issued.json()).data.accessToken;
const bot = new Client({ name: 'triage-bot', version: '1.0.0' });
await bot.connect(
  new StreamableHTTPClientTransport(new URL(mcpUrl), { requestInit: { headers: { Authorization: `Bearer ${agentToken}` } } }),
);
const forBot = await bot.callTool({ name: 'my_issues' }).catch((error) => ({ isError: true, content: [{ text: error.message }] }));
console.log(`agent: ${forBot.isError ? 'refused' : 'allowed'}: ${forBot.content[0].text}`);
await bot.close();

// 3. A person signs in. The browser comes back to this address with the code.
//    The state shows that the answer belongs to the sign-in of this program.
const { hostname, port, pathname } = new URL(redirectUri);
const state = randomBytes(16).toString('hex');
let deliverCode;
const callback = http.createServer((req, res) => {
  const url = new URL(req.url, redirectUri);
  if (url.pathname !== pathname) return res.writeHead(404).end();
  if (url.searchParams.get('state') !== state) return res.writeHead(400).end('Unknown sign-in.');
  res.end('You can close this window.');
  deliverCode(url.searchParams.get('code'));
});
callback.listen(Number(port), hostname);
const code = new Promise((resolve) => (deliverCode = resolve));

// What the MCP SDK needs for the authorization code flow with PKCE. This
// client keeps everything in memory.
let tokens;
let codeVerifier;
const provider = {
  redirectUrl: redirectUri,
  state: () => state,
  clientMetadata: { client_name: 'Engineering MCP client', redirect_uris: [redirectUri] },
  clientInformation: () => ({ client_id: process.env.MCP_CLIENT_ID }),
  tokens: () => tokens,
  saveTokens: (saved) => (tokens = saved),
  saveCodeVerifier: (verifier) => (codeVerifier = verifier),
  codeVerifier: () => codeVerifier,
  redirectToAuthorization: (url) => console.log(`person: open ${url}`),
};

const person = new Client({ name: 'engineering-mcp-client', version: '1.0.0' });
let transport = new StreamableHTTPClientTransport(new URL(mcpUrl), { authProvider: provider });
try {
  await person.connect(transport);
} catch (error) {
  if (!(error instanceof UnauthorizedError)) throw error;
  await transport.finishAuth(await code);
  // A transport starts only once, so the client connects with a new one.
  transport = new StreamableHTTPClientTransport(new URL(mcpUrl), { authProvider: provider });
  await person.connect(transport);
}
const forPerson = await person.callTool({ name: 'my_issues' });
console.log(`person: ${forPerson.content[0].text}`);

await person.close();
callback.close();
