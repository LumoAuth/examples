#!/usr/bin/env node
// The Release Agent acts for Alex Rivera on the Warehouse and Vendor servers.
//
// Alex signs in to the Developer CLI in the browser (OAuth 2.1 with PKCE). The
// Release Agent exchanges Alex's token for a delegated token for each server
// (RFC 8693): `sub` names Alex and `act` names the agent. A server asks
// LumoAuth about the agent that makes the call, not about Alex. Alex may run
// `run_query` and `check_sla`, the Release Agent may not, so the agent cannot
// run them for Alex.
//
// Usage: npm run delegate

import { createHash, randomBytes } from 'node:crypto';
import http from 'node:http';
import { LumoAgent } from '@lumoauth/agent';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { inspectSafeJwtClaims, loadDotEnv, requireAgentConfig } from './tracer.mjs';

loadDotEnv();
requireAgentConfig([
  { name: 'LUMOAUTH_ORG_ID', hint: 'Your LumoAuth organization slug.', portal: '' },
  { name: 'DEVELOPER_MCP_CLIENT_ID', hint: 'Client ID of Toolshed Developer CLI.', portal: 'applications' },
  { name: 'RELEASE_AGENT_CLIENT_ID', hint: 'Release Agent ID (agt_...).', portal: 'agents' },
  { name: 'RELEASE_AGENT_CLIENT_SECRET', hint: 'Release Agent client secret.', portal: 'agents' },
]);

const lumoauthUrl = (process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
const orgId = process.env.LUMOAUTH_ORG_ID;
const gatewayUrl = (process.env.GATEWAY_PUBLIC_URL || 'http://localhost:8080').replace(/\/+$/, '');
const warehouseUrl = `${gatewayUrl}/warehouse/mcp`;
const vendorUrl = `${gatewayUrl}/vendor/mcp`;
const vendorProxyUrl = (process.env.VENDOR_PROXY_URL || 'http://localhost:3003/vendor/mcp').replace(/\/+$/, '');
const redirectUri = 'http://localhost:8765/callback';
const warehouseScopes = ['warehouse:read', 'warehouse:query'];

// 1. Alex signs in. The token is for the organization's API (`resource` = the
//    issuer), not for an MCP server: LumoAuth never lets an agent act with a
//    token that was handed to another server. A request for the Warehouse
//    scopes must name a resource.
const discovery = await fetch(`${lumoauthUrl}/orgs/${orgId}/api/v1/.well-known/openid-configuration`);
if (!discovery.ok) throw new Error(`LumoAuth metadata answered HTTP ${discovery.status}`);
const metadata = await discovery.json();
const state = randomBytes(24).toString('base64url');
const verifier = randomBytes(32).toString('base64url');
const authorize = new URL(metadata.authorization_endpoint);
authorize.search = new URLSearchParams({
  response_type: 'code',
  client_id: process.env.DEVELOPER_MCP_CLIENT_ID,
  redirect_uri: redirectUri,
  scope: ['openid', ...warehouseScopes, 'vendor:read'].join(' '),
  state,
  code_challenge: createHash('sha256').update(verifier).digest('base64url'),
  code_challenge_method: 'S256',
  resource: metadata.issuer,
}).toString();

const code = await new Promise((resolve, reject) => {
  const server = http.createServer((request, response) => {
    const address = new URL(request.url, redirectUri);
    if (address.pathname !== '/callback' || address.searchParams.get('state') !== state) {
      response.writeHead(400).end('This answer does not belong to the sign-in.');
      return;
    }
    response.writeHead(200, { 'Content-Type': 'text/plain' }).end('You can close this window.');
    server.close();
    const value = address.searchParams.get('code');
    if (value) resolve(value);
    else reject(new Error(`LumoAuth answered ${address.searchParams.get('error') ?? 'without a code'}`));
  });
  server.on('error', reject);
  server.listen(8765, 'localhost', () => console.log(`Sign in as Alex Rivera:\n\n  ${authorize}\n`));
});

const tokenResponse = await fetch(metadata.token_endpoint, {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri,
    client_id: process.env.DEVELOPER_MCP_CLIENT_ID,
    code_verifier: verifier,
  }),
});
const userTokens = await tokenResponse.json();
if (!tokenResponse.ok) throw new Error(`The sign-in failed: ${userTokens.error ?? tokenResponse.status}`);

// 2. The Release Agent exchanges Alex's token for a token for one server.
const agent = new LumoAgent({
  baseUrl: lumoauthUrl,
  orgId,
  clientId: process.env.RELEASE_AGENT_CLIENT_ID,
  clientSecret: process.env.RELEASE_AGENT_CLIENT_SECRET,
});
agent.delegation.setUserToken('alex', userTokens.access_token);

// 3. The agent calls the server for Alex, lists its tools, and tries a tool
//    that Alex may run and the agent may not.
async function actForAlex(name, resource, address, serverScopes, tool, args) {
  const delegated = await agent.delegation.exchange('alex', serverScopes, { resource });
  const { payload } = inspectSafeJwtClaims(delegated);
  console.log(`\n${name}: delegated token with sub=${payload.sub} (Alex), act.sub=${payload.act?.sub} (the agent), scope="${payload.scope}"`);

  const client = new Client({ name: 'toolshed-delegate', version: '1.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(address), {
      requestInit: { headers: { Authorization: `Bearer ${delegated}` } },
    }),
  );
  try {
    const whoami = JSON.parse((await client.callTool({ name: 'whoami' })).content?.[0]?.text ?? '{}');
    const actor = typeof whoami.actor === 'object' ? whoami.actor?.sub : whoami.actor;
    console.log(`${name}: the server sees subject=${whoami.subject}, actor=${actor}`);

    const tools = (await client.listTools()).tools.map((item) => item.name).sort();
    console.log(`${name}: tools of the Release Agent acting for Alex: ${tools.join(', ') || 'none'}`);

    const answer = await client
      .callTool({ name: tool, arguments: args })
      .catch((error) => ({ isError: true, content: [{ text: error.message }] }));
    const text = answer.content?.[0]?.text ?? '';
    if (answer.isError) {
      console.log(`${name}: ${tool} for Alex refused (${text})`);
    } else {
      console.log(`${name}: ${tool} for Alex ran, which it must not (${text})`);
      process.exitCode = 1;
    }
  } finally {
    await client.close();
  }
}

// lumoauth-fastmcp asks LumoAuth about the agent.
await actForAlex('Warehouse', warehouseUrl, warehouseUrl, warehouseScopes, 'run_query', { sql: 'SELECT * FROM release_metrics' });

// `lumoauth secure` asks LumoAuth about the agent too. It serves the registered
// Vendor server, so the token for that server works there. Envoy refuses the
// same call, but it cannot filter a tool list.
if (await fetch(new URL('/healthz', vendorProxyUrl)).then((res) => res.ok, () => false)) {
  await actForAlex('Vendor', vendorUrl, vendorProxyUrl, ['vendor:read'], 'check_sla', { vendor_id: 'vnd-acme' });
} else {
  console.log(`\nThe vendor proxy does not answer at ${vendorProxyUrl}, so its check was skipped.`);
}
