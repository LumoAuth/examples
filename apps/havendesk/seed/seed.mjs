#!/usr/bin/env node
/**
 * Idempotent seed script for Havendesk.
 *
 * Creates every LumoAuth resource that Havendesk needs through the Admin API:
 *   1. Custom OAuth scopes for ticketing and billing
 *   2. RFC 9396 authorization details type `billing_refund`
 *   3. Confidential OAuth application for the Next.js dashboard
 *   4. Two tool-authorizer OAuth clients and two MCP server registrations
 *   5. Agent "Haven" with delegation enabled, separate owner, and Ed25519 AAuth keypair
 *   6. Per-tool MCP grants for Haven on both servers
 *   7. Roles `support-rep` and `support-lead` with their permissions
 *   8. Approval and agent-lifecycle webhook (when WEBHOOK_URL is a public https URL)
 *
 * Running this script a second time creates no duplicates and keeps existing secrets
 * unless `--rotate` is passed.
 *
 * Usage:
 *   npm run seed
 *   node seed/seed.mjs --rotate
 */
import { createPublicKey, generateKeyPairSync, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { APP_ROOT, call, ensure, list, org, portalUrl, printEnv, requireAdminConfig, url } from './admin.mjs';

requireAdminConfig();

const rotate = process.argv.includes('--rotate');
const appUrl = (process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '');
const ticketingResource = process.env.TICKETING_MCP_URL || 'http://localhost:8001/mcp';
const billingResource = process.env.BILLING_MCP_URL || 'http://localhost:8002/mcp';
const aauthAgentUrl = process.env.HAVEN_AAUTH_AGENT_URL || 'https://haven.northwind-labs.example';
const aauthKeyRel = process.env.HAVEN_AAUTH_PRIVATE_KEY_FILE || './keys/haven-aauth.pem';
const aauthKeyPath = resolve(APP_ROOT, aauthKeyRel);

console.log(`Seeding Havendesk in organization "${org}" at ${url}...\n`);

// 1. Custom OAuth scopes shared by the dashboard, Haven, and both MCP servers.
const customScopes = [
  ['tickets:read', 'Read support tickets and customer threads in Havendesk.'],
  ['tickets:write', 'Draft and post customer replies in Havendesk.'],
  ['billing:read', 'Read customer invoices and billing history in Havendesk.'],
  ['billing:refund', 'Issue customer refunds through the Havendesk billing server.'],
];
for (const [name, description] of customScopes) {
  const { created } = await ensure('/admin/scopes', (s) => s.name === name, { name, description });
  console.log(`  [scope] ${name}: ${created ? 'created' : 'already exists'}`);
}

// 2. RFC 9396 authorization details type for structured refund approvals.
const { created: rarCreated } = await ensure(
  '/admin/authorization-details-types',
  (t) => t.type === 'billing_refund',
  {
    type: 'billing_refund',
    name: 'Billing refund',
    description: 'Customer invoice refund requested by Haven (write for under $100, transfer for $100+).',
    allowedFields: ['actions', 'identifier', 'locations'],
    allowedActions: ['write', 'transfer'],
  },
);
console.log(`  [rar-type] billing_refund: ${rarCreated ? 'created' : 'already exists'}`);

// 3. Confidential OAuth application for the Next.js Havendesk dashboard.
const dashboardScopes = [
  'openid',
  'profile',
  'email',
  'offline_access',
  'jit:approve',
  'tickets:read',
  'tickets:write',
  'billing:read',
  'billing:refund',
];
const redirectUris = [`${appUrl}/api/auth/callback`];
const { item: dashboardApp, created: dashboardCreated } = await ensure(
  '/admin/clients',
  (c) => c.name === 'Havendesk Dashboard',
  {
    name: 'Havendesk Dashboard',
    redirectUris,
    isConfidential: true,
    scopes: dashboardScopes,
  },
);
if (!dashboardCreated) {
  await call('PATCH', `/admin/clients/${dashboardApp.clientId}`, { redirectUris, scopes: dashboardScopes });
}
let dashboardSecret = dashboardApp.secret || process.env.LUMOAUTH_CLIENT_SECRET || '';
if (!dashboardCreated && rotate) {
  dashboardSecret = (await call('POST', `/admin/clients/${dashboardApp.clientId}/rotate-secret`)).data.secret;
}
console.log(`  [client] Havendesk Dashboard (${dashboardApp.clientId}): ${dashboardCreated ? 'created' : 'already exists'}`);

// 4. Two confidential clients for MCP per-tool authorization (mcp:authorize).
async function ensureMcpAuthorizerClient(name, envKey) {
  const { item, created } = await ensure('/admin/clients', (c) => c.name === name, {
    name,
    grantTypes: ['client_credentials'],
    scopes: ['mcp:authorize'],
    isConfidential: true,
  });
  let secret = item.secret || process.env[envKey] || '';
  if (!created && rotate) {
    secret = (await call('POST', `/admin/clients/${item.clientId}/rotate-secret`)).data.secret;
  }
  console.log(`  [client] ${name} (${item.clientId}): ${created ? 'created' : 'already exists'}`);
  return { client: item, secret };
}

const ticketingClient = await ensureMcpAuthorizerClient('Havendesk Ticketing MCP', 'TICKETING_MCP_CLIENT_SECRET');
const billingClient = await ensureMcpAuthorizerClient('Havendesk Billing MCP', 'BILLING_MCP_CLIENT_SECRET');

// 5. Two registered MCP servers: ticketing and billing.
const { item: ticketingServer, created: ticketingCreated } = await ensure(
  '/admin/mcp/servers',
  (s) => s.resource_uri === ticketingResource,
  {
    name: 'Havendesk Ticketing',
    description: 'Ticket queue tools (list, get, draft_reply, post_reply) with per-tool authorization.',
    resource_uri: ticketingResource,
    endpoint_url: ticketingResource,
    scopes_supported: ['tickets:read', 'tickets:write'],
    basic_scopes: ['tickets:read'],
    tool_authorizer_client_ids: [ticketingClient.client.clientId],
    require_dpop: false,
  },
);
console.log(`  [mcp] Havendesk Ticketing (${ticketingServer.server_id}): ${ticketingCreated ? 'created' : 'already exists'}`);

const { item: billingServer, created: billingCreated } = await ensure(
  '/admin/mcp/servers',
  (s) => s.resource_uri === billingResource,
  {
    name: 'Havendesk Billing',
    description: 'Customer invoice history and refund tools with just-in-time approval checks.',
    resource_uri: billingResource,
    endpoint_url: billingResource,
    scopes_supported: ['billing:read', 'billing:refund'],
    basic_scopes: ['billing:read'],
    tool_authorizer_client_ids: [billingClient.client.clientId],
    require_dpop: false,
  },
);
console.log(`  [mcp] Havendesk Billing (${billingServer.server_id}): ${billingCreated ? 'created' : 'already exists'}`);

// 6. Agent "Haven" with delegation enabled, separate owner, and Ed25519 AAuth keypair.
const havenCapabilities = ['tickets:read', 'tickets:write', 'billing:read', 'billing:refund'];
const { item: haven, created: havenCreated } = await ensure('/admin/agents', (a) => a.name === 'Haven', {
  name: 'Haven',
  description: 'Havendesk AI copilot that works tickets next to support representatives and asks before large refunds.',
  identityType: 'client_secret',
  capabilities: havenCapabilities,
  canActOnBehalfOfUsers: true,
});
let havenSecret = haven.clientSecret || process.env.AGENT_CLIENT_SECRET || '';
if (!havenCreated) {
  await call('PATCH', `/admin/agents/${haven.agentId}`, {
    capabilities: havenCapabilities,
    canActOnBehalfOfUsers: true,
  });
  if (rotate) {
    havenSecret = (await call('POST', `/admin/agents/${haven.agentId}/rotate-credentials`)).data.clientSecret;
  }
}
console.log(`  [agent] Haven (${haven.agentId}): ${havenCreated ? 'created' : 'already exists'}`);

// Assign a dedicated service-owner user so the representative signing in can
// review Haven's JIT requests and create auto-approve rules (separation of duties).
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
await call('PATCH', `/admin/agents/${haven.agentId}`, { ownerId: owner.id });
console.log(`  [owner] ${owner.email}: ${ownerCreated ? 'created and assigned' : 'assigned as Haven owner'}`);

// Generate or reuse Haven's Ed25519 AAuth signing keypair (kept outside git in keys/).
mkdirSync(resolve(APP_ROOT, 'keys'), { recursive: true });
let keyCreated = false;
if (!existsSync(aauthKeyPath)) {
  const { privateKey } = generateKeyPairSync('ed25519');
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  writeFileSync(aauthKeyPath, pem, { mode: 0o600 });
  keyCreated = true;
}
const { kty, crv, x } = createPublicKey(readFileSync(aauthKeyPath, 'utf8')).export({ format: 'jwk' });
const havenJwks = { keys: [{ kty, crv, x, use: 'sig', kid: 'haven-key-1' }] };
console.log(`  [aauth-key] ${aauthKeyRel}: ${keyCreated ? 'generated Ed25519 keypair' : 'reused existing keypair'}`);

// 7. Per-tool MCP grants for Haven on both servers.
await call('PUT', `/admin/mcp/servers/${ticketingServer.server_id}/grants/${haven.agentId}`, {
  tools: ['list_tickets', 'get_ticket', 'draft_reply', 'post_reply'],
});
await call('PUT', `/admin/mcp/servers/${billingServer.server_id}/grants/${haven.agentId}`, {
  tools: ['get_billing_history', 'issue_refund'],
});
console.log('  [mcp-grants] Granted ticketing and billing tools to Haven');

// 8. Permissions and roles: support-rep and support-lead.
const customPermissions = [
  ['tickets.read', 'Read support tickets', 'View customer support tickets in Havendesk.'],
  ['tickets.reply', 'Reply to tickets', 'Accept copilot drafts and post replies to customers.'],
  ['billing.read', 'Read customer billing', 'View customer invoices and refund status.'],
];
for (const [slug, name, description] of customPermissions) {
  await ensure('/admin/permissions', (p) => p.slug === slug, { slug, name, description });
}

const { item: repRole, created: repCreated } = await ensure('/admin/roles', (r) => r.slug === 'support-rep', {
  name: 'Support Representative',
  slug: 'support-rep',
  description: 'Works tickets with Haven and approves refund requests.',
});
await call('PUT', `/admin/roles/${repRole.id}/permissions`, {
  permissions: ['jit.approve', 'tickets.read', 'tickets.reply', 'billing.read'],
});
console.log(`  [role] support-rep (${repRole.id}): ${repCreated ? 'created' : 'already exists'}`);

const { item: leadRole, created: leadCreated } = await ensure('/admin/roles', (r) => r.slug === 'support-lead', {
  name: 'Support Lead',
  slug: 'support-lead',
  description: 'Reviews every approval, inspects the audit timeline, and can suspend Haven.',
});
await call('PUT', `/admin/roles/${leadRole.id}/permissions`, {
  permissions: ['jit.approve', 'agents.view', 'agents.edit', 'audit.view', 'tickets.read', 'tickets.reply', 'billing.read'],
});
console.log(`  [role] support-lead (${leadRole.id}): ${leadCreated ? 'created' : 'already exists'}`);

// Optionally assign roles to existing organization users named in .env.
const allUsers = await list('/admin/users');
for (const [envVar, role] of [
  ['APPROVER_EMAIL', repRole],
  ['LEAD_EMAIL', leadRole],
]) {
  const email = process.env[envVar];
  if (!email) continue;
  const user = allUsers.find((u) => u.email?.toLowerCase() === email.toLowerCase());
  if (!user) {
    console.log(`  [role-assign] Skipped ${envVar}=${email} (user not found yet in org "${org}")`);
    continue;
  }
  await call('POST', `/admin/roles/${role.id}/users`, { userId: user.id }).catch(() => {});
  console.log(`  [role-assign] Assigned ${role.slug} to ${user.email}`);
}

// 9. Approval & agent-lifecycle webhook (requires a public https:// URL).
const webhookUrl = process.env.WEBHOOK_URL || '';
const webhookEvents = [
  'jit.approval_required',
  'jit.request.approved',
  'jit.request.denied',
  'agent.updated',
  'agent.revoked',
];
let webhookSecret = process.env.LUMOAUTH_WEBHOOK_SECRET || '';
if (webhookUrl.startsWith('https://')) {
  const { item: hook, created: hookCreated } = await ensure(
    '/admin/webhooks',
    (w) => w.url === webhookUrl,
    {
      url: webhookUrl,
      events: webhookEvents,
      isActive: true,
    },
  );
  if (hook.secret) webhookSecret = hook.secret;
  console.log(`  [webhook] ${webhookUrl} (${hook.id}): ${hookCreated ? 'created' : 'already exists'}`);
} else {
  console.log('  [webhook] Skipped API creation (WEBHOOK_URL is not a public https:// URL).');
  console.log('            For local delivery, run: lumo tunnel http://localhost:3000/api/webhooks/lumoauth');
}

// 10. Print .env values and the two portal-only finishing steps.
const sessionSecret = process.env.LUMOAUTH_SECRET || randomBytes(32).toString('hex');

printEnv({
  NEXT_PUBLIC_LUMOAUTH_DOMAIN: url,
  NEXT_PUBLIC_LUMOAUTH_ORG_ID: org,
  NEXT_PUBLIC_LUMOAUTH_CLIENT_ID: dashboardApp.clientId,
  LUMOAUTH_CLIENT_SECRET: dashboardSecret || '<already set — run with --rotate to replace>',
  LUMOAUTH_SECRET: sessionSecret,
  AGENT_CLIENT_ID: haven.agentId,
  AGENT_CLIENT_SECRET: havenSecret || '<already set — run with --rotate to replace>',
  HAVEN_AAUTH_AGENT_URL: aauthAgentUrl,
  HAVEN_AAUTH_PRIVATE_KEY_FILE: aauthKeyRel,
  TICKETING_MCP_SERVER_ID: ticketingServer.server_id,
  TICKETING_MCP_CLIENT_ID: ticketingClient.client.clientId,
  TICKETING_MCP_CLIENT_SECRET: ticketingClient.secret || '<already set — run with --rotate to replace>',
  BILLING_MCP_SERVER_ID: billingServer.server_id,
  BILLING_MCP_CLIENT_ID: billingClient.client.clientId,
  BILLING_MCP_CLIENT_SECRET: billingClient.secret || '<already set — run with --rotate to replace>',
  ...(webhookSecret ? { LUMOAUTH_WEBHOOK_SECRET: webhookSecret } : {}),
});

console.log('\nPortal steps that have no Admin API endpoint:');
console.log(`  1. Auto-approve rule for refunds under $100:`);
console.log(`     Open ${portalUrl}/agents/rules/auto-approve`);
console.log('     Create a rule for Agent "Haven", Authorization type "billing_refund", Action "write".');
console.log(`  2. Optional AAuth inline JWKS (for RFC 9421 signed AAuth tokens):`);
console.log(`     Open ${portalUrl}/agents and paste this JWKS for "${aauthAgentUrl}":`);
console.log(`     ${JSON.stringify(havenJwks)}`);
console.log('\nSeed complete.');
