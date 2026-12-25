#!/usr/bin/env node
/**
 * Idempotent seed script for Concierge.
 *
 * Creates every LumoAuth resource that Concierge needs through the Admin API:
 *   1. OAuth scopes for the calendar and the travel tools
 *   2. Confidential OAuth application for the Next.js app
 *   3. Agent "Concierge" with its own owner, its capabilities and a daily budget
 *   4. OAuth client and registration of the MCP server, and the tool grants of Concierge
 *   5. Jordan Patel, the person who signs in, with a password that is printed once
 *
 * Running this script a second time creates no duplicates and keeps existing secrets
 * unless `--rotate` is passed.
 *
 * Usage:
 *   npm run seed
 *   npm run seed -- --rotate
 */
import { randomBytes } from 'node:crypto';
import { call, ensure, org, portalUrl, printEnv, requireAdminConfig, url } from './admin.mjs';

requireAdminConfig();

const rotate = process.argv.includes('--rotate');
const appUrl = (process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '');
const travelResource = process.env.TRAVEL_MCP_URL || 'http://localhost:4102/mcp';

console.log(`Seeding Concierge in organization "${org}" at ${url}...\n`);

// 1. OAuth scopes. They are also the capabilities of the agent.
const toolScopes = {
  'calendar:read': 'Read your linked calendar.',
  'calendar:write': 'Add events to your linked calendar.',
  'travel:search': 'Search flights with your linked travel account.',
  'travel:book': 'Book flights that you allowed with your linked travel account.',
};
for (const [name, description] of Object.entries(toolScopes)) {
  const { created } = await ensure('/admin/scopes', (s) => s.name === name, { name, description });
  console.log(`  [scope] ${name}: ${created ? 'created' : 'already exists'}`);
}
const scopeNames = Object.keys(toolScopes);

// 2. The application with which people sign in.
const appSettings = {
  redirectUris: [`${appUrl}/api/auth/callback`],
  postLogoutRedirectUris: [`${appUrl}/`],
  scopes: ['openid', 'profile', 'email', 'offline_access', ...scopeNames],
};
const { item: webApp, created: webAppCreated } = await ensure('/admin/clients', (c) => c.name === 'Concierge App', {
  name: 'Concierge App',
  isConfidential: true,
  ...appSettings,
});
let webAppSecret = webApp.secret || process.env.LUMOAUTH_CLIENT_SECRET || '';
if (!webAppCreated) {
  await call('PATCH', `/admin/clients/${webApp.clientId}`, appSettings);
  if (rotate) webAppSecret = (await call('POST', `/admin/clients/${webApp.clientId}/rotate-secret`)).data.secret;
}
console.log(`  [client] Concierge App (${webApp.clientId}): ${webAppCreated ? 'created' : 'already exists'}`);

// 3. The agent. `flight_booking:book` lets it ask for a booking. The person still decides.
const agentSettings = {
  capabilities: [...scopeNames, 'flight_booking:book'],
  canActOnBehalfOfUsers: true,
  budgetPolicy: { max_tokens_per_day: 200000, max_api_calls_per_day: 1000 },
};
const { item: concierge, created: conciergeCreated } = await ensure('/admin/agents', (a) => a.name === 'Concierge', {
  name: 'Concierge',
  description: 'Reads your calendar, finds flights, and books one after you allow it.',
  identityType: 'client_secret',
  ...agentSettings,
});
let agentSecret = concierge.clientSecret || process.env.LUMOAUTH_AGENT_CLIENT_SECRET || '';
if (!conciergeCreated) {
  await call('PATCH', `/admin/agents/${concierge.agentId}`, agentSettings);
  if (rotate) {
    agentSecret = (await call('POST', `/admin/agents/${concierge.agentId}/rotate-credentials`)).data.clientSecret;
  }
}
console.log(`  [agent] Concierge (${concierge.agentId}): ${conciergeCreated ? 'created' : 'already exists'}`);

// The owner of an agent may not approve its requests, not even for a trip of their own.
// The agent would belong to you, the owner of the API key. Give it an owner of its own.
const { item: owner, created: ownerCreated } = await ensure(
  '/admin/users',
  (u) => u.email === 'maya.chen@northwind-labs.example',
  {
    email: 'maya.chen@northwind-labs.example',
    name: 'Maya Chen',
    password: `${randomBytes(18).toString('base64url')}#Aa1`,
    emailVerified: true,
  },
);
await call('PATCH', `/admin/agents/${concierge.agentId}`, { ownerId: owner.id });
console.log(`  [owner] ${owner.email}: ${ownerCreated ? 'created and assigned' : 'assigned'}`);

// 4. The MCP server with the calendar and travel tools, and the client with which it asks
// LumoAuth whether an agent may use a tool.
const { item: mcpClient, created: mcpClientCreated } = await ensure(
  '/admin/clients',
  (c) => c.name === 'Concierge Travel MCP',
  {
    name: 'Concierge Travel MCP',
    grantTypes: ['client_credentials'],
    scopes: ['mcp:authorize'],
    isConfidential: true,
  },
);
let mcpClientSecret = mcpClient.secret || process.env.TRAVEL_MCP_CLIENT_SECRET || '';
if (!mcpClientCreated && rotate) {
  mcpClientSecret = (await call('POST', `/admin/clients/${mcpClient.clientId}/rotate-secret`)).data.secret;
}
console.log(`  [client] Concierge Travel MCP (${mcpClient.clientId}): ${mcpClientCreated ? 'created' : 'already exists'}`);

const serverSettings = {
  scopes_supported: scopeNames,
  basic_scopes: ['calendar:read', 'travel:search'],
  tool_authorizer_client_ids: [mcpClient.clientId],
  // People sign in to the app, not to this server. The app asks for the same scopes
  // without naming the server, and only the agent asks for a token for the server.
  require_resource_param: false,
};
const { item: travelServer, created: travelServerCreated } = await ensure(
  '/admin/mcp/servers',
  (s) => s.resource_uri === travelResource,
  {
    name: 'Concierge Travel Tools',
    description: 'Calendar and travel tools that use the linked accounts of the signed-in person.',
    resource_uri: travelResource,
    endpoint_url: travelResource,
    ...serverSettings,
  },
);
if (!travelServerCreated) await call('PATCH', `/admin/mcp/servers/${travelServer.server_id}`, serverSettings);
await call('PUT', `/admin/mcp/servers/${travelServer.server_id}/grants/${concierge.agentId}`, {
  tools: ['list_calendar_events', 'create_calendar_event', 'search_flights', 'book_flight'],
});
console.log(`  [mcp] Concierge Travel Tools (${travelServer.server_id}): ${travelServerCreated ? 'created' : 'already exists'}, 4 tools granted`);

// 5. The person who signs in.
const userEmail = (process.env.DEMO_USER_EMAIL || 'jordan.patel@northwind-labs.example').toLowerCase();
const demoPassword = process.env.DEMO_USER_PASSWORD || `${randomBytes(15).toString('base64url')}#Aa1`;
const { created: userCreated } = await ensure('/admin/users', (u) => u.email?.toLowerCase() === userEmail, {
  email: userEmail,
  name: 'Jordan Patel',
  password: demoPassword,
  emailVerified: true,
});
console.log(`  [user] ${userEmail}: ${userCreated ? 'created' : 'already exists'}`);

const values = {
  NEXT_PUBLIC_LUMOAUTH_DOMAIN: url,
  NEXT_PUBLIC_LUMOAUTH_ORG_ID: org,
  NEXT_PUBLIC_LUMOAUTH_CLIENT_ID: webApp.clientId,
  LUMOAUTH_CLIENT_SECRET: webAppSecret,
  LUMOAUTH_SECRET: process.env.LUMOAUTH_SECRET || randomBytes(32).toString('hex'),
  LUMOAUTH_AGENT_CLIENT_ID: concierge.agentId,
  LUMOAUTH_AGENT_CLIENT_SECRET: agentSecret,
  TRAVEL_MCP_SERVER_ID: travelServer.server_id,
  TRAVEL_MCP_CLIENT_ID: mcpClient.clientId,
  TRAVEL_MCP_CLIENT_SECRET: mcpClientSecret,
  ...(userCreated ? { DEMO_USER_PASSWORD: demoPassword } : {}),
};
printEnv(values);

const unknown = Object.keys(values).filter((name) => !values[name]);
if (unknown.length > 0) {
  console.log(`\nLumoAuth shows a secret only once, and these are not in .env: ${unknown.join(', ')}.`);
  console.log('Run `npm run seed -- --rotate` to get new ones.');
}

const connection = (name, port, client, secret, scopes) => `
  Connection name         ${name}
  Client ID               ${client}
  Client secret           ${secret}
  Scopes                  ${scopes}
  Authorization endpoint  https://<tunnel to port ${port}>/oauth/authorize
  Token endpoint          https://<tunnel to port ${port}>/oauth/token
  Revocation endpoint     https://<tunnel to port ${port}>/oauth/revoke`;
console.log(`
The two connections are made in the portal, because a person enters their secrets there.
Open ${portalUrl}/connections/create once for each, with the template
"Custom OAuth 2.0 provider", "User-delegated", and Concierge as the permitted agent:
${connection('Northwind Calendar', 4103, process.env.CALENDAR_OAUTH_CLIENT_ID || 'northwind-calendar-client', process.env.CALENDAR_OAUTH_CLIENT_SECRET || 'northwind-calendar-secret', 'calendar:read calendar:write')}
${connection('Globex Travel', 4104, process.env.TRAVEL_OAUTH_CLIENT_ID || 'globex-travel-client', process.env.TRAVEL_OAUTH_CLIENT_SECRET || 'globex-travel-secret', 'travel:search travel:book')}

Then paste the two connection IDs into CALENDAR_CONNECTION_ID and TRAVEL_CONNECTION_ID.

Seed complete.`);
