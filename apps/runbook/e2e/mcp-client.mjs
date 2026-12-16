// A small scripted MCP client for the walkthrough test. It stands in for the coding
// agent: it signs in to the LumoAuth MCP server in the same way (dynamic client
// registration, authorization code with PKCE, loopback callback), but no model runs.
import { randomBytes } from 'node:crypto';
import http from 'node:http';
import { auth } from '@modelcontextprotocol/sdk/client/auth.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

/**
 * Runs one authorization and returns the tokens. `openPage(url)` brings the person to the
 * sign-in page. Tokens stay in memory: a real client keeps them in the system keychain.
 */
export async function signInToMcp({ mcpUrl, openPage, timeoutMs = 300_000 }) {
  const state = randomBytes(24).toString('base64url');
  let finish;
  const answer = new Promise((resolve, reject) => {
    finish = { resolve, reject };
  });
  answer.catch(() => {});

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname !== '/callback') return res.writeHead(404).end();
    res.writeHead(200, { 'Content-Type': 'text/plain' }).end('You can close this page.');
    if (url.searchParams.get('state') !== state) return finish.reject(new Error('The state parameter does not match.'));
    const code = url.searchParams.get('code');
    if (!code) return finish.reject(new Error(url.searchParams.get('error') ?? 'The answer has no code.'));
    return finish.resolve(code);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const redirectUrl = `http://127.0.0.1:${server.address().port}/callback`;

  let client;
  let verifier;
  let tokens;
  let pageUrl;
  const provider = {
    redirectUrl,
    clientMetadata: {
      client_name: 'Runbook walkthrough',
      redirect_uris: [redirectUrl],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    },
    state: () => state,
    clientInformation: () => client,
    saveClientInformation: (value) => void (client = value),
    tokens: () => tokens,
    saveTokens: (value) => void (tokens = value),
    redirectToAuthorization: (url) => void (pageUrl = url),
    saveCodeVerifier: (value) => void (verifier = value),
    codeVerifier: () => verifier,
  };

  const timer = setTimeout(() => finish.reject(new Error('Nobody signed in before the time limit.')), timeoutMs);
  try {
    await auth(provider, { serverUrl: mcpUrl });
    const [code] = await Promise.all([answer, openPage(pageUrl.href)]);
    await auth(provider, { serverUrl: mcpUrl, authorizationCode: code });
    return tokens;
  } finally {
    clearTimeout(timer);
    server.close();
    server.closeAllConnections();
  }
}

/** Opens an MCP session with an access token and returns helpers for tool calls. */
export async function openMcp({ mcpUrl, accessToken }) {
  const client = new Client({ name: 'runbook-walkthrough', version: '1.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(mcpUrl), {
      requestInit: { headers: { Authorization: `Bearer ${accessToken}` } },
    }),
  );
  return {
    async listTools() {
      const tools = [];
      let cursor;
      do {
        const page = await client.listTools(cursor ? { cursor } : undefined);
        tools.push(...page.tools);
        cursor = page.nextCursor;
      } while (cursor);
      return tools;
    },
    /** Calls a tool and returns its structured result. A tool error becomes an exception. */
    async call(name, args = {}) {
      const result = await client.callTool({ name, arguments: args });
      if (result.isError) throw new Error(`${name}: ${result.content?.[0]?.text ?? 'the tool returned an error'}`);
      return result.structuredContent ?? JSON.parse(result.content[0].text);
    },
    close: () => client.close(),
  };
}
