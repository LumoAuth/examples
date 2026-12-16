#!/usr/bin/env node
// Connects to the Warehouse server as a person, the way a coding agent does.
//
// The MCP SDK follows the 401 answer to LumoAuth, the developer signs in and
// agrees in the browser, and the code comes back to this program (OAuth 2.1
// with PKCE). Tokens stay in memory and end with the program.
//
// Usage: npm run developer

import { randomBytes } from 'node:crypto';
import http from 'node:http';
import { UnauthorizedError } from '@modelcontextprotocol/sdk/client/auth.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { loadDotEnv, requireAgentConfig } from './tracer.mjs';

loadDotEnv();
requireAgentConfig([
  { name: 'LUMOAUTH_ORG_ID', hint: 'Your LumoAuth organization slug.', portal: '' },
  { name: 'DEVELOPER_MCP_CLIENT_ID', hint: 'Client ID of Toolshed Developer CLI.', portal: 'applications' },
]);

const gatewayUrl = (process.env.GATEWAY_PUBLIC_URL || 'http://localhost:8080').replace(/\/+$/, '');
const warehouseUrl = new URL(`${gatewayUrl}/warehouse/mcp`);
const redirectUrl = 'http://localhost:8765/callback';
const state = randomBytes(24).toString('base64url');
let tokens;
let verifier;

const provider = {
  redirectUrl,
  clientMetadata: { client_name: 'Toolshed Developer CLI', redirect_uris: [redirectUrl] },
  clientInformation: () => ({ client_id: process.env.DEVELOPER_MCP_CLIENT_ID }),
  state: () => state,
  tokens: () => tokens,
  saveTokens: (value) => void (tokens = value),
  saveCodeVerifier: (value) => void (verifier = value),
  codeVerifier: () => verifier,
  redirectToAuthorization: (address) => console.log(`Open this address and sign in:\n\n  ${address}\n`),
};

/** Waits for the browser to come back with a code. Refuses an answer with another state. */
function receiveCode() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((request, response) => {
      const address = new URL(request.url, redirectUrl);
      if (address.pathname !== '/callback' || address.searchParams.get('state') !== state) {
        response.writeHead(400).end('This answer does not belong to the sign-in.');
        return;
      }
      const code = address.searchParams.get('code');
      response.writeHead(200, { 'Content-Type': 'text/plain' }).end('You can close this window.');
      server.close();
      if (code) resolve(code);
      else reject(new Error(`LumoAuth answered ${address.searchParams.get('error') ?? 'without a code'}`));
    });
    server.on('error', reject);
    server.listen(8765, 'localhost');
  });
}

async function connect() {
  const client = new Client({ name: 'toolshed-developer', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(warehouseUrl, { authProvider: provider });
  try {
    await client.connect(transport);
    return client;
  } catch (error) {
    if (!(error instanceof UnauthorizedError)) throw error;
    await transport.finishAuth(await code);
    return undefined;
  }
}

const code = receiveCode();
code.catch(() => {});
const client = (await connect()) ?? (await connect());

const tools = (await client.listTools()).tools.map((tool) => tool.name).sort();
console.log(`Your tools on the Warehouse server: ${tools.join(', ') || 'none'}`);
if (tools.includes('run_query')) {
  const answer = await client.callTool({ name: 'run_query', arguments: { sql: 'SELECT * FROM release_metrics' } });
  console.log(`run_query: ${answer.content?.[0]?.text}`);
} else {
  console.log('The seed prints how to give this account access. A server remembers a decision for 30 seconds.');
}
await client.close();
process.exit(0);
