// Does what a coding agent does with the LumoAuth MCP server: it registers,
// signs you in, and calls tools. Use it to check a connection without an agent.
//
//   node mcp-clients/manage-lumoauth-from-an-agent/js/check.mjs
//
// The program prints an address. Open it in a browser, choose your
// organization, sign in, and give Applications the access "Read and change".
import http from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { auth } from '@modelcontextprotocol/sdk/client/auth.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

// One address for each region: https://eu.app.lumoauth.dev/mcp for the EU.
const serverUrl = `${(process.env.LUMOAUTH_URL ?? 'https://app.lumoauth.dev').replace(/\/+$/, '')}/mcp`;
const redirectUri = process.env.MCP_CLIENT_REDIRECT_URI ?? 'http://localhost:8765/callback';

// The browser comes back to this address with the code.
let deliverCode;
const callback = http.createServer((req, res) => {
  const url = new URL(req.url, redirectUri);
  if (url.pathname !== new URL(redirectUri).pathname) return res.writeHead(404).end();
  res.end('You can close this window.');
  deliverCode(url.searchParams.get('code'));
});
callback.listen(Number(new URL(redirectUri).port));
const code = new Promise((resolve) => (deliverCode = resolve));

// The MCP SDK registers the client, runs the authorization code flow with
// PKCE, and keeps the tokens. This client keeps everything in memory.
let clientInformation;
let tokens;
let codeVerifier;
const provider = {
  redirectUrl: redirectUri,
  clientMetadata: {
    client_name: 'Organization check script',
    redirect_uris: [redirectUri],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
  },
  clientInformation: () => clientInformation,
  saveClientInformation: (info) => (clientInformation = info),
  tokens: () => tokens,
  saveTokens: (saved) => (tokens = saved),
  saveCodeVerifier: (verifier) => (codeVerifier = verifier),
  codeVerifier: () => codeVerifier,
  redirectToAuthorization: (url) => console.log(`sign in: open ${url}`),
};

// 1. Ask for read access everywhere, and for changes to applications.
const scope = [
  ...['users', 'groups', 'roles', 'permissions', 'clients', 'agents', 'webhooks', 'audit'].map((area) => `manage:${area}:read`),
  'manage:clients:write',
].join(' ');
if ((await auth(provider, { serverUrl, scope })) === 'REDIRECT') {
  await auth(provider, { serverUrl, authorizationCode: await code });
}
callback.close();
console.log(`access: ${tokens.scope}`);

const client = new Client({ name: 'organization-check', version: '1.0.0' });
await client.connect(
  new StreamableHTTPClientTransport(new URL(serverUrl), {
    requestInit: { headers: { Authorization: `Bearer ${tokens.access_token}` } },
  }),
);
const call = async (name, args = {}) => (await client.callTool({ name, arguments: args })).structuredContent;

// 2. whoami names the organization and the person. Check them before a change.
const me = await call('whoami');
console.log(`organization: ${me.organization.name} (${me.organization.address}), as ${me.user?.email}`);
console.log(`tools: ${(await client.listTools()).tools.length}`);

// 3. Find the application, or create it, and print the setting for the .env file.
const name = 'Northwind storefront';
const found = await call('list_applications', { search: name });
let app = (found.data ?? found.items ?? []).find((a) => a.name === name);
if (!app) {
  app = await call('create_application', {
    name,
    redirectUris: ['http://localhost:3000/auth/callback'],
    isConfidential: false,
  });
  app = app.data ?? app;
}
console.log(`application: ${app.name}`);
console.log(`LUMOAUTH_CLIENT_ID=${app.clientId}`);

// 4. Roles have read access only, so a change is refused.
try {
  await call('create_role', { name: 'Storefront manager' });
  console.log('create_role: allowed');
} catch (error) {
  console.log(`create_role: refused (${error.code ?? error.message})`);
}

await client.close();
