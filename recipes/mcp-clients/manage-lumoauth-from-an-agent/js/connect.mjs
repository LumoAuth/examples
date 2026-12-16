// Connects to the LumoAuth MCP server as a person. The check script and the
// small agent share it. It registers, signs the person in, and returns the
// connected client.
import { randomBytes } from 'node:crypto';
import http from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { auth } from '@modelcontextprotocol/sdk/client/auth.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

// One address for each region: https://eu.app.lumoauth.dev/mcp for the EU.
const serverUrl = `${(process.env.LUMOAUTH_URL ?? 'https://app.lumoauth.dev').replace(/\/+$/, '')}/mcp`;
const redirectUri = process.env.MCP_CLIENT_REDIRECT_URI ?? 'http://localhost:8765/callback';

export async function connect(name) {
  // The browser comes back to this address with the code. The state shows
  // that the answer belongs to the sign-in that this program started.
  const { hostname, port, pathname } = new URL(redirectUri);
  const state = randomBytes(16).toString('hex');
  let settle;
  const answer = new Promise((resolve) => (settle = resolve));
  const callback = http.createServer((req, res) => {
    const url = new URL(req.url, redirectUri);
    if (url.pathname !== pathname) return res.writeHead(404).end();
    if (url.searchParams.get('state') !== state) return res.writeHead(400).end('Unknown sign-in.');
    res.end('You can close this window.');
    settle({ code: url.searchParams.get('code'), error: url.searchParams.get('error') });
  });
  callback.listen(Number(port), hostname);

  // The MCP SDK registers the client, runs the authorization code flow with
  // PKCE, and keeps the tokens. This client keeps everything in memory.
  let clientInformation;
  let tokens;
  let codeVerifier;
  const provider = {
    redirectUrl: redirectUri,
    state: () => state,
    clientMetadata: {
      client_name: name,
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

  // Ask for read access everywhere, and for changes to applications.
  const scope = [
    ...['users', 'groups', 'roles', 'permissions', 'clients', 'agents', 'webhooks', 'audit'].map((area) => `manage:${area}:read`),
    'manage:clients:write',
  ].join(' ');
  if ((await auth(provider, { serverUrl, scope })) === 'REDIRECT') {
    const { code, error } = await answer;
    callback.close();
    if (!code) throw new Error(`The sign-in ended without access: ${error}`);
    await auth(provider, { serverUrl, authorizationCode: code });
  }
  console.log(`access: ${tokens.scope}`);

  const client = new Client({ name: 'lumoauth-recipe', version: '1.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(serverUrl), {
      requestInit: { headers: { Authorization: `Bearer ${tokens.access_token}` } },
    }),
  );
  return client;
}
