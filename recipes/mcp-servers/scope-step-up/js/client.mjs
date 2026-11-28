// An MCP client that signs a person in with the basic scopes, and asks for
// one more scope when a tool needs it.
//
//   node mcp-servers/scope-step-up/js/client.mjs
//
// Start the server first, in another terminal. The client prints an address
// two times. Open each in a browser, sign in and approve.
import http from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { UnauthorizedError } from '@modelcontextprotocol/sdk/client/auth.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const mcpUrl = process.env.MCP_URL ?? 'http://localhost:3000/mcp';
const redirectUri = process.env.MCP_CLIENT_REDIRECT_URI ?? 'http://localhost:8765/callback';

// The browser comes back to this address with the authorization code.
let deliverCode;
const callback = http.createServer((req, res) => {
  const url = new URL(req.url, redirectUri);
  if (url.pathname !== new URL(redirectUri).pathname) return res.writeHead(404).end();
  res.end('You can close this window.');
  deliverCode(url.searchParams.get('code'));
});
callback.listen(Number(new URL(redirectUri).port));
const nextCode = () => new Promise((resolve) => (deliverCode = resolve));

// What the SDK needs to run the authorization code flow with PKCE. This
// client keeps everything in memory.
let tokens;
let codeVerifier;
const provider = {
  redirectUrl: redirectUri,
  clientMetadata: { client_name: 'Local MCP client', redirect_uris: [redirectUri] },
  clientInformation: () => ({ client_id: process.env.MCP_CLIENT_ID }),
  tokens: () => tokens,
  // The SDK tries a refresh before it asks the person again, and a refresh
  // cannot add a scope. This client therefore keeps no refresh token.
  saveTokens: ({ refresh_token, ...saved }) => {
    tokens = saved;
    console.log(`token: scope "${saved.scope}"`);
  },
  saveCodeVerifier: (verifier) => (codeVerifier = verifier),
  codeVerifier: () => codeVerifier,
  // The SDK built this address from the challenge of the server and from the
  // metadata of LumoAuth. A desktop client opens the browser here.
  redirectToAuthorization: (url) => console.log(`authorize: scope "${url.searchParams.get('scope')}"\n  open ${url}`),
};

const newTransport = () => new StreamableHTTPClientTransport(new URL(mcpUrl), { authProvider: provider });
const client = new Client({ name: 'local-mcp-client', version: '1.0.0' });

// 1. The first request has no token. The 401 challenge names the basic
//    scopes, and the SDK starts an authorization request for them.
let transport = newTransport();
try {
  await client.connect(transport);
} catch (error) {
  if (!(error instanceof UnauthorizedError)) throw error;
  await transport.finishAuth(await nextCode());
  // A transport starts only once, so the client connects with a new one.
  transport = newTransport();
  await client.connect(transport);
}

const invoices = await client.callTool({ name: 'list_invoices' });
console.log('list_invoices:', invoices.content[0].text);

// 2. The refund needs invoices:refund. The server answers 403
//    insufficient_scope, and the SDK starts a second authorization request.
const call = { name: 'refund', arguments: { invoiceId: 'INV-1001' } };
let refund;
try {
  refund = await client.callTool(call);
} catch (error) {
  if (!(error instanceof UnauthorizedError)) throw error;
  await transport.finishAuth(await nextCode());
  refund = await client.callTool(call);
}
console.log('refund:', refund.content[0].text);

await client.close();
callback.close();
