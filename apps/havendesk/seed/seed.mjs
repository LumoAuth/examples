#!/usr/bin/env node
/**
 * Idempotent seed script for Havendesk.
 *
 * Creates every LumoAuth resource that Havendesk needs through the Admin API:
 *   1. Custom OAuth scopes for ticketing and billing
 *   2. RFC 9396 authorization details type `billing_refund`
 *   3. Confidential OAuth application for the Next.js dashboard
 *   4. Two tool-authorizer OAuth clients and two MCP server registrations
 *   5. Agent "Haven" with its own owner, its signing key and its tool grants
 *   6. Roles `support-rep` and `support-lead` with their permissions
 *   7. One user for each role, with a password that is printed once
 *   8. Webhook for approvals and agent changes (when WEBHOOK_URL is a public https address)
 *
 * Running this script a second time creates no duplicates and keeps existing secrets
 * unless `--rotate` is passed.
 *
 * Usage:
 *   npm run seed
 *   npm run seed -- --rotate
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
    description: 'Refund of a customer invoice: `write` under $100, `transfer` from $100.',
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
// The representative grants the scopes of BOTH servers in one sign-in, and Haven then
// exchanges that token for one token per server. A sign-in can name only one `resource`,
// so the servers must not require it there. Each server still accepts only tokens that
// name its own address as the audience.
const delegatedServerPolicy = { require_resource_param: false, require_dpop: false };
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
    ...delegatedServerPolicy,
  },
);
if (!ticketingCreated) await call('PUT', `/admin/mcp/servers/${ticketingServer.server_id}`, delegatedServerPolicy);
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
    ...delegatedServerPolicy,
  },
);
if (!billingCreated) await call('PUT', `/admin/mcp/servers/${billingServer.server_id}`, delegatedServerPolicy);
console.log(`  [mcp] Havendesk Billing (${billingServer.server_id}): ${billingCreated ? 'created' : 'already exists'}`);

// 6. Agent "Haven": may act for people, has its own owner and its own signing key.
// `billing_refund:write` is the just-in-time request for a small refund. An
// auto-approve rule only matches a request inside the agent's capabilities.
const havenCapabilities = ['tickets:read', 'tickets:write', 'billing:read', 'billing:refund', 'billing_refund:write'];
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

// The owner of an agent may not approve its requests or write auto-approve rules for it.
// The agent would belong to you, the owner of the API key. Give it an owner of its own.
const { item: owner, created: ownerCreated } = await ensure(
  '/admin/users',
  (u) => u.email === 'maya.chen@havendesk.example',
  {
    email: 'maya.chen@havendesk.example',
    name: 'Maya Chen',
    password: `${randomBytes(18).toString('base64url')}#Aa1`,
    emailVerified: true,
  },
);
await call('PATCH', `/admin/agents/${haven.agentId}`, { ownerId: owner.id });
console.log(`  [owner] ${owner.email}: ${ownerCreated ? 'created and assigned' : 'assigned as Haven owner'}`);

// Haven signs its calls to the billing server with this Ed25519 key (kept outside git in
// keys/). The billing server gets the public half only.
mkdirSync(resolve(APP_ROOT, 'keys'), { recursive: true });
let keyCreated = false;
if (!existsSync(aauthKeyPath)) {
  const { privateKey } = generateKeyPairSync('ed25519');
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  writeFileSync(aauthKeyPath, pem, { mode: 0o600 });
  keyCreated = true;
}
const { kty, crv, x } = createPublicKey(readFileSync(aauthKeyPath, 'utf8')).export({ format: 'jwk' });
writeFileSync(
  resolve(APP_ROOT, 'keys/haven-aauth.pub.json'),
  `${JSON.stringify({ keys: [{ kty, crv, x, use: 'sig', kid: 'haven-key-1' }] }, null, 2)}\n`,
);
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
  ['tickets.refund', 'Request refunds', 'Ask Haven to issue a refund on a customer invoice.'],
];
for (const [slug, name, description] of customPermissions) {
  await ensure('/admin/permissions', (p) => p.slug === slug, { slug, name, description });
}

const { item: repRole, created: repCreated } = await ensure('/admin/roles', (r) => r.slug === 'support-rep', {
  name: 'Support Representative',
  slug: 'support-rep',
  description: 'Works tickets with Haven and asks for refunds.',
});
await call('PUT', `/admin/roles/${repRole.id}/permissions`, {
  permissions: ['tickets.read', 'tickets.reply', 'tickets.refund'],
});
console.log(`  [role] support-rep (${repRole.id}): ${repCreated ? 'created' : 'already exists'}`);

const { item: leadRole, created: leadCreated } = await ensure('/admin/roles', (r) => r.slug === 'support-lead', {
  name: 'Support Lead',
  slug: 'support-lead',
  description: 'Reviews every approval, inspects the audit timeline, and can suspend Haven.',
});
await call('PUT', `/admin/roles/${leadRole.id}/permissions`, {
  permissions: ['jit.approve', 'agents.view', 'agents.edit', 'audit.view', 'tickets.read', 'tickets.reply', 'tickets.refund'],
});
console.log(`  [role] support-lead (${leadRole.id}): ${leadCreated ? 'created' : 'already exists'}`);

// 9. Two people who can sign in: a representative and a support lead.
const demoPassword = process.env.DEMO_USER_PASSWORD || `${randomBytes(15).toString('base64url')}#Aa1`;
let demoUserCreated = false;
const people = [
  ['SUPPORT_REP_EMAIL', 'sam.rivera@havendesk.example', 'Sam Rivera', repRole],
  ['SUPPORT_LEAD_EMAIL', 'lena.ortiz@havendesk.example', 'Lena Ortiz', leadRole],
];
for (const [envVar, fallback, name, role] of people) {
  const email = (process.env[envVar] || fallback).toLowerCase();
  const { item: user, created } = await ensure('/admin/users', (u) => u.email?.toLowerCase() === email, {
    email,
    name,
    password: demoPassword,
    emailVerified: true,
  });
  demoUserCreated ||= created;
  const members = await list(`/admin/roles/${role.id}/users`);
  const alreadyMember = members.some((m) => m.id === user.id);
  if (!alreadyMember) await call('POST', `/admin/roles/${role.id}/users`, { userId: user.id });
  console.log(
    `  [user] ${email}: ${created ? 'created' : 'already exists'}, ${role.slug} ${alreadyMember ? 'already assigned' : 'assigned'}`,
  );
}

// 10. Approval and agent webhook. LumoAuth delivers only to a public https:// address.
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
  console.log('  [webhook] skipped: WEBHOOK_URL is not a public https:// address (optional)');
}

const sessionSecret = process.env.LUMOAUTH_SECRET || randomBytes(32).toString('hex');
const values = {
  NEXT_PUBLIC_LUMOAUTH_DOMAIN: url,
  NEXT_PUBLIC_LUMOAUTH_ORG_ID: org,
  NEXT_PUBLIC_LUMOAUTH_CLIENT_ID: dashboardApp.clientId,
  LUMOAUTH_CLIENT_SECRET: dashboardSecret,
  LUMOAUTH_SECRET: sessionSecret,
  AGENT_CLIENT_ID: haven.agentId,
  AGENT_CLIENT_SECRET: havenSecret,
  TICKETING_MCP_SERVER_ID: ticketingServer.server_id,
  TICKETING_MCP_CLIENT_ID: ticketingClient.client.clientId,
  TICKETING_MCP_CLIENT_SECRET: ticketingClient.secret,
  BILLING_MCP_SERVER_ID: billingServer.server_id,
  BILLING_MCP_CLIENT_ID: billingClient.client.clientId,
  BILLING_MCP_CLIENT_SECRET: billingClient.secret,
  ...(demoUserCreated ? { DEMO_USER_PASSWORD: demoPassword } : {}),
  ...(webhookSecret ? { LUMOAUTH_WEBHOOK_SECRET: webhookSecret } : {}),
};
printEnv(values);

const unknown = Object.keys(values).filter((name) => !values[name]);
if (unknown.length > 0) {
  console.log(`\nLumoAuth shows a secret only once, and these are not in .env: ${unknown.join(', ')}.`);
  console.log('Run `npm run seed -- --rotate` to get new ones.');
}

console.log('\nOne step is left in the portal, because only a person can write an auto-approve rule:');
console.log(`  1. Open ${portalUrl}/agents/rules/auto-approve and select "Create rule".`);
console.log('  2. Agent: Haven. Authorization type: billing_refund. Actions the rule may approve: write.');
console.log('\nSeed complete.');
