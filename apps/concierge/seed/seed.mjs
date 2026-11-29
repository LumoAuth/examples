#!/usr/bin/env node
/**
 * Idempotent seed script for Concierge.
 *
 * Creates every LumoAuth resource that Concierge needs through the Admin API:
 *   1. Custom OAuth scopes (`calendar:read`, `calendar:write`, `travel:search`, `travel:book`)
 *   2. Passkey sign-in, magic-link fallback, and CIMD enabled on the organization
 *   3. Confidential OAuth application for the mobile-first Next.js app
 *   4. Concierge agent (`canActOnBehalfOfUsers: true`, capabilities, and daily budget)
 *   5. Confidential client for MCP per-tool authorization (`mcp:authorize`)
 *   6. Travel MCP server registration + per-tool grants for Concierge
 *   7. Optional CIMD document check and optional DCR initial access token (`--enable-dcr`)
 *
 * Running this script a second time creates no duplicates and preserves existing
 * secrets unless `--rotate` is passed.
 *
 * Usage:
 *   npm run seed
 *   node seed/seed.mjs --rotate
 *   node seed/seed.mjs --enable-dcr
 */
import { randomBytes } from 'node:crypto';
import { ApiError, call, ensure, org, portalUrl, printEnv, requireAdminConfig, url } from './admin.mjs';

requireAdminConfig();

const rotate = process.argv.includes('--rotate');
const enableDcr = process.argv.includes('--enable-dcr');
const appUrl = (process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '');
const travelMcpResource = process.env.TRAVEL_MCP_URL || 'http://localhost:4102/mcp';
const cimdClientId = process.env.CONCIERGE_CIMD_CLIENT_ID || '';

console.log(`Seeding Concierge in organization "${org}" at ${url}...\n`);

// 1. Custom OAuth scopes shared by the mobile app, Concierge agent, and Travel MCP server.
const customScopes = [
  ['calendar:read', 'Read events and check conflicts in your linked calendar.'],
  ['calendar:write', 'Add booked travel itineraries to your linked calendar.'],
  ['travel:search', 'Search flights and itineraries through your linked travel account.'],
  ['travel:book', 'Book flights through your linked travel account after phone approval.'],
];
for (const [name, description] of customScopes) {
  const { created } = await ensure('/admin/scopes', (s) => s.name === name, { name, description });
  console.log(`  [scope] ${name}: ${created ? 'created' : 'already exists'}`);
}

// 2. Enable passkeys, CIMD, and magic-link fallback on the organization when the API key allows settings writes.
let initialAccessToken = process.env.INITIAL_ACCESS_TOKEN || '';
try {
  const authPatch = {
    passkey_enabled: true,
    cimd_enabled: true,
    ...(enableDcr
      ? (() => {
          initialAccessToken = `iat_${randomBytes(24).toString('base64url')}`;
          return { dynamic_client_registration_enabled: true, initial_access_tokens: [initialAccessToken] };
        })()
      : {}),
  };
  await call('PATCH', '/admin/settings/auth', authPatch);
  console.log(
    `  [settings] passkeys + CIMD enabled${enableDcr ? ' + DCR initial access token issued' : ''}`,
  );
} catch (error) {
  if (error instanceof ApiError && (error.status === 403 || error.status === 400)) {
    console.log(
      `  [settings] Skipped /admin/settings/auth (${error.status}) — verify passkeys and CIMD in ${portalUrl}/settings/authentication`,
    );
  } else {
    throw error;
  }
}

try {
  await call('PATCH', '/admin/settings/branding', { magic_link_enabled: true });
  console.log('  [settings] magic-link sign-in fallback enabled');
} catch (error) {
  if (error instanceof ApiError && (error.status === 403 || error.status === 400)) {
    console.log(
      `  [settings] Skipped /admin/settings/branding (${error.status}) — verify magic link in ${portalUrl}/settings/authentication`,
    );
  } else {
    throw error;
  }
}

// 3. Confidential OAuth application for the Next.js Concierge mobile app.
const appScopes = [
  'openid',
  'profile',
  'email',
  'offline_access',
  'calendar:read',
  'calendar:write',
  'travel:search',
  'travel:book',
];
const redirectUris = [`${appUrl}/api/auth/callback`];
const postLogoutRedirectUris = [`${appUrl}/`];
const { item: webApp, created: webAppCreated } = await ensure(
  '/admin/clients',
  (c) => c.name === 'Concierge App',
  {
    name: 'Concierge App',
    redirectUris,
    postLogoutRedirectUris,
    isConfidential: true,
    scopes: appScopes,
  },
);
if (!webAppCreated) {
  await call('PATCH', `/admin/clients/${webApp.clientId}`, {
    redirectUris,
    postLogoutRedirectUris,
    scopes: appScopes,
  });
}
let webAppSecret = webApp.secret || process.env.LUMOAUTH_CLIENT_SECRET || '';
if (!webAppCreated && rotate) {
  webAppSecret = (await call('POST', `/admin/clients/${webApp.clientId}/rotate-secret`)).data.secret;
}
console.log(`  [client] Concierge App (${webApp.clientId}): ${webAppCreated ? 'created' : 'already exists'}`);

// 4. Concierge agent with delegation enabled, travel + calendar capabilities, and daily budget.
const agentCapabilities = ['calendar:read', 'calendar:write', 'travel:search', 'travel:book'];
const budgetPolicy = {
  max_tokens_per_day: 50000,
  max_cost_per_day_usd: 5,
  max_api_calls_per_day: 250,
};
const { item: concierge, created: conciergeCreated } = await ensure(
  '/admin/agents',
  (a) => a.name === 'Concierge',
  {
    name: 'Concierge',
    description:
      'Personal travel and calendar assistant that acts for the signed-in person and asks on their phone before booking.',
    identityType: 'client_secret',
    capabilities: agentCapabilities,
    canActOnBehalfOfUsers: true,
    budgetPolicy,
  },
);
let agentSecret = concierge.clientSecret || process.env.AGENT_CLIENT_SECRET || '';
if (!conciergeCreated) {
  await call('PATCH', `/admin/agents/${concierge.agentId}`, {
    capabilities: agentCapabilities,
    canActOnBehalfOfUsers: true,
    budgetPolicy,
  });
  if (rotate) {
    agentSecret = (await call('POST', `/admin/agents/${concierge.agentId}/rotate-credentials`)).data
      .clientSecret;
  }
}
console.log(
  `  [agent] Concierge (${concierge.agentId}): ${conciergeCreated ? 'created' : 'already exists'} (budget: ${budgetPolicy.max_tokens_per_day} tokens/day, $${budgetPolicy.max_cost_per_day_usd}/day)`,
);

// 5. Confidential client for the Travel MCP server's per-tool policy checks (`mcp:authorize`).
const { item: mcpAuthClient, created: mcpClientCreated } = await ensure(
  '/admin/clients',
  (c) => c.name === 'Concierge Travel MCP',
  {
    name: 'Concierge Travel MCP',
    grantTypes: ['client_credentials'],
    scopes: ['mcp:authorize'],
    isConfidential: true,
  },
);
let mcpClientSecret = mcpAuthClient.secret || process.env.TRAVEL_MCP_CLIENT_SECRET || '';
if (!mcpClientCreated && rotate) {
  mcpClientSecret = (await call('POST', `/admin/clients/${mcpAuthClient.clientId}/rotate-secret`)).data
    .secret;
}
console.log(
  `  [client] Concierge Travel MCP (${mcpAuthClient.clientId}): ${mcpClientCreated ? 'created' : 'already exists'}`,
);

// 6. Register the Travel MCP server and grant Concierge access to its four tools.
const { item: travelServer, created: travelServerCreated } = await ensure(
  '/admin/mcp/servers',
  (s) => s.resource_uri === travelMcpResource,
  {
    name: 'Concierge Travel Tools',
    description:
      'Calendar and travel tools that fetch short-lived Token Vault tokens on behalf of the signed-in person.',
    resource_uri: travelMcpResource,
    endpoint_url: travelMcpResource,
    scopes_supported: agentCapabilities,
    basic_scopes: ['calendar:read', 'travel:search'],
    tool_authorizer_client_ids: [mcpAuthClient.clientId],
    require_dpop: false,
  },
);
if (!travelServerCreated) {
  await call('PATCH', `/admin/mcp/servers/${travelServer.server_id}`, {
    scopes_supported: agentCapabilities,
    basic_scopes: ['calendar:read', 'travel:search'],
    tool_authorizer_client_ids: [mcpAuthClient.clientId],
  });
}
await call('PUT', `/admin/mcp/servers/${travelServer.server_id}/grants/${concierge.agentId}`, {
  tools: ['list_calendar_events', 'create_calendar_event', 'search_flights', 'book_flight'],
});
console.log(
  `  [mcp] Concierge Travel Tools (${travelServer.server_id}): ${travelServerCreated ? 'created' : 'already exists'} + 4 tool grants`,
);

// 7. Optional CIMD verification when CONCIERGE_CIMD_CLIENT_ID points at a public https:// URL.
if (cimdClientId.startsWith('https://')) {
  try {
    const check = await call('POST', '/admin/clients/cimd/check', {
      client_id: cimdClientId,
      refresh: true,
    });
    const verdict = check?.data?.ok ? 'accepted' : `rejected (${check?.data?.reason})`;
    console.log(`  [cimd] Checked ${cimdClientId}: ${verdict}`);
  } catch (error) {
    console.log(`  [cimd] Could not check ${cimdClientId}: ${error.message}`);
  }
}

// 8. Print .env values and the portal-only steps (Token Vault connections + optional AI Gateway).
const sessionSecret = process.env.LUMOAUTH_SECRET || randomBytes(32).toString('hex');

printEnv({
  NEXT_PUBLIC_LUMOAUTH_DOMAIN: url,
  NEXT_PUBLIC_LUMOAUTH_ORG_ID: org,
  NEXT_PUBLIC_LUMOAUTH_CLIENT_ID: webApp.clientId,
  LUMOAUTH_CLIENT_SECRET: webAppSecret || '<already set — run with --rotate to replace>',
  LUMOAUTH_SECRET: sessionSecret,
  AGENT_CLIENT_ID: concierge.agentId,
  AGENT_CLIENT_SECRET: agentSecret || '<already set — run with --rotate to replace>',
  TRAVEL_MCP_SERVER_ID: travelServer.server_id,
  TRAVEL_MCP_CLIENT_ID: mcpAuthClient.clientId,
  TRAVEL_MCP_CLIENT_SECRET: mcpClientSecret || '<already set — run with --rotate to replace>',
  ...(initialAccessToken ? { INITIAL_ACCESS_TOKEN: initialAccessToken } : {}),
});

console.log('\nPortal steps that have no Admin API endpoint:');
console.log('  1. Add two Token Vault connections (public https:// endpoints required):');
console.log(`     Open ${portalUrl}/connections/create`);
console.log('     For local runs, expose the two sample OAuth services over HTTPS first:');
console.log('       lumo tunnel http://localhost:4103   # Northwind Calendar OAuth + API');
console.log('       lumo tunnel http://localhost:4104   # Globex Travel OAuth + API');
console.log('     Create two "Custom OAuth 2.0 provider" user-delegated connections:');
console.log('       a) Northwind Calendar');
console.log('          Authorize: https://<calendar-tunnel>/oauth/authorize');
console.log('          Token:     https://<calendar-tunnel>/oauth/token');
console.log('          Revoke:    https://<calendar-tunnel>/oauth/revoke');
console.log('          Client ID: northwind-calendar-client   Secret: northwind-calendar-secret');
console.log('          Scopes:    calendar:read calendar:write');
console.log(`          Agent access: Only selected agents -> Concierge (${concierge.agentId})`);
console.log('       b) Globex Travel');
console.log('          Authorize: https://<travel-tunnel>/oauth/authorize');
console.log('          Token:     https://<travel-tunnel>/oauth/token');
console.log('          Revoke:    https://<travel-tunnel>/oauth/revoke');
console.log('          Client ID: globex-travel-client   Secret: globex-travel-secret');
console.log('          Scopes:    travel:search travel:book');
console.log(`          Agent access: Only selected agents -> Concierge (${concierge.agentId})`);
console.log('     Copy each Connection ID (`conn_...`) into CALENDAR_CONNECTION_ID and TRAVEL_CONNECTION_ID in .env.');
console.log('  2. Optional AI Gateway key (for metered LLM spending per agent):');
console.log(`     Open ${portalUrl}/integrations/agent-ecosystem, connect LiteLLM/Portkey/Kong/Cloudflare,`);
console.log(`     then issue Concierge's gateway key on ${portalUrl}/agents and set AI_GATEWAY_BASE_URL + AI_GATEWAY_API_KEY.`);
console.log('  3. Enroll a passkey and the LumoAuth mobile app (for push approvals):');
console.log(`     Open ${url}/account/security as your test user.`);
console.log('\nSeed complete.');
