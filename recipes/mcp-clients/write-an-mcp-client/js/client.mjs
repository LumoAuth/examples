// An MCP client that signs a person in, written step by step: from the first
// 401 to a token for the server, and a second sign-in when a tool needs more.
//
//   node mcp-clients/write-an-mcp-client/js/client.mjs
//
// Start an MCP server first, in another terminal. The client prints an
// address. Open it in a browser, sign in and approve.
import crypto from 'node:crypto';
import http from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const mcpUrl = process.env.MCP_URL ?? 'http://localhost:3000/mcp';
const clientId = process.env.MCP_CLIENT_ID;
const redirectUri = process.env.MCP_CLIENT_REDIRECT_URI ?? 'http://localhost:8765/callback';
const tool = process.env.MCP_TOOL ?? 'refund';
const toolArguments = JSON.parse(process.env.MCP_TOOL_ARGS ?? '{"invoice_id": "INV-1001"}');

const getJson = async (url) => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response.json();
};
// One value of a WWW-Authenticate header, such as resource_metadata or scope.
const param = (header, name) => new RegExp(`${name}="([^"]*)"`).exec(header ?? '')?.[1];

// 1. Call the server without a token. The 401 challenge names the metadata
//    of the server, and the scopes to ask for first.
const first = await fetch(mcpUrl, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
});
const challenge = first.headers.get('www-authenticate');
const metadataUrl = param(challenge, 'resource_metadata');
console.log(`no token: ${first.status}, metadata ${metadataUrl}`);

// 2. The metadata names the resource (the audience of the token) and the
//    authorization server. The metadata of that server is at the well-known
//    address between its host and its path, and it must name the same issuer.
const metadata = await getJson(metadataUrl);
const issuer = metadata.authorization_servers[0];
const { origin, pathname } = new URL(issuer);
const server = await getJson(`${origin}/.well-known/oauth-authorization-server${pathname}`);
if (server.issuer !== issuer) throw new Error(`The metadata names the issuer ${server.issuer}, not ${issuer}.`);
console.log(`resource: ${metadata.resource}, issuer ${issuer}`);

// The browser comes back to the redirect URI with the code.
let deliver;
const callback = http.createServer((req, res) => {
  const url = new URL(req.url, redirectUri);
  if (url.pathname !== new URL(redirectUri).pathname) return res.writeHead(404).end();
  res.end('You can close this window.');
  deliver(url.searchParams);
});
callback.listen(Number(new URL(redirectUri).port));

// 3. The authorization code flow with PKCE. The resource parameter asks for a
//    token for this server only.
async function signIn(scope) {
  const verifier = crypto.randomBytes(32).toString('base64url');
  const state = crypto.randomBytes(16).toString('base64url');
  const authorize = new URL(server.authorization_endpoint);
  authorize.search = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirectUri,
    scope,
    state,
    resource: metadata.resource,
    code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
  });
  console.log(`authorize: scope "${scope}"\n  open ${authorize}`);

  const answer = await new Promise((resolve) => (deliver = resolve));
  if (answer.get('state') !== state) throw new Error('The state does not match.');
  // The answer names the issuer, so that it cannot come from another server.
  if (answer.has('iss') && answer.get('iss') !== issuer) throw new Error('The answer comes from another issuer.');
  if (!answer.get('code')) throw new Error(`Sign-in failed: ${answer.get('error')}`);

  const response = await fetch(server.token_endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: answer.get('code'),
      redirect_uri: redirectUri,
      client_id: clientId,
      code_verifier: verifier,
      resource: metadata.resource,
    }),
  });
  const tokens = await response.json();
  if (!response.ok) throw new Error(`The token request failed: ${tokens.error_description ?? tokens.error}`);
  console.log(`token: scope "${tokens.scope}"`);
  return tokens;
}

// 4. Call the tools with the token. The fetch function keeps the last
//    WWW-Authenticate header, which names a missing scope.
let lastChallenge;
const recordingFetch = async (url, init) => {
  const response = await fetch(url, init);
  lastChallenge = response.headers.get('www-authenticate') ?? lastChallenge;
  return response;
};
async function connect(accessToken) {
  const client = new Client({ name: 'my-mcp-client', version: '1.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(mcpUrl), {
      fetch: recordingFetch,
      requestInit: { headers: { Authorization: `Bearer ${accessToken}` } },
    }),
  );
  return client;
}

let tokens = await signIn(param(challenge, 'scope') ?? metadata.scopes_supported.join(' '));
let client = await connect(tokens.access_token);
console.log(`tools: ${(await client.listTools()).tools.map((t) => t.name).join(', ')}`);

let result;
try {
  result = await client.callTool({ name: tool, arguments: toolArguments });
} catch (error) {
  // A valid token without the scope of the tool gets 403 insufficient_scope.
  // Ask the person again, for the scopes held so far and the missing ones.
  const missing = param(lastChallenge, 'scope');
  if (error.code !== 403 || !missing) throw error;
  console.log(`${tool}: 403, needs "${missing}"`);
  await client.close();
  tokens = await signIn([...new Set([...tokens.scope.split(' '), ...missing.split(' ')])].join(' '));
  client = await connect(tokens.access_token);
  result = await client.callTool({ name: tool, arguments: toolArguments });
}
console.log(`${tool}: ${result.content[0].text}`);

await client.close();
callback.close();
