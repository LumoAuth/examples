#!/usr/bin/env node
// Idempotent seed script for Wire Desk (Northwind Labs Treasury Desk).
//
// Creates every LumoAuth resource that Wire Desk needs:
//   1. Fictional agent owner (ops-owner@northwind-labs.example) for separation of duties
//   2. Fictional test treasurer (treasurer@northwind-labs.example) with role `treasury-approver`
//   3. Role `treasury-approver` carrying permission `jit.approve`
//   4. Wire Agent (`wires:plan`, `canActOnBehalfOfUsers: true`, DPoP-bound tokens, daily budget)
//   5. Payments API protected resource (`require_dpop: true`) + confidential introspection client
//
// Running this script a second time updates settings in place and creates no duplicates:
//   npm run seed
// Pass --rotate to generate fresh secrets for an existing agent or API client.
import { randomBytes } from 'node:crypto';
import {
  call,
  ensure,
  isConfigured,
  list,
  org,
  portalUrl,
  printEnv,
  requireSeedConfig,
  url,
} from './admin.mjs';

requireSeedConfig();

const rotateSecrets = process.argv.includes('--rotate');
const paymentsResourceUri = (
  process.env.PAYMENTS_API_RESOURCE_URI ||
  process.env.PAYMENTS_API_URL ||
  'http://localhost:8001'
).replace(/\/+$/, '');
const treasurerEmail = (
  process.env.APPROVER_EMAIL || 'treasurer@northwind-labs.example'
).trim();
const ownerEmail = 'ops-owner@northwind-labs.example';

const AGENT_BUDGET_POLICY = {
  max_tokens_per_day: 25000,
  max_cost_per_day_usd: 2.5,
  max_api_calls_per_hour: 120,
};

async function assignUserToRole(roleId, userId) {
  const assigned = await list(`/admin/roles/${roleId}/users`);
  const alreadyAssigned = assigned.some((u) => u.id === userId || u.userId === userId);
  if (!alreadyAssigned) {
    await call('POST', `/admin/roles/${roleId}/users`, { userId });
    return true;
  }
  return false;
}

async function main() {
  console.log(`Seeding Wire Desk in organization "${org}" (${portalUrl()})...\n`);

  // 1. Fictional agent owner (Nadia Park).
  //    LumoAuth prevents an agent's owner from approving its own JIT requests
  //    (separation of duties), so Wire Agent is owned by this operations account.
  const { item: owner, created: ownerCreated } = await ensure(
    '/admin/users',
    (u) => u.email === ownerEmail,
    {
      email: ownerEmail,
      name: 'Nadia Park',
      password: `${randomBytes(18).toString('base64url')}#Aa1`,
      emailVerified: true,
    },
  );
  console.log(
    `[1/5] Agent owner ${owner.email} — ${ownerCreated ? 'created' : 'reused'}`,
  );

  // 2. Fictional test treasurer (Jordan Alvarez).
  //    If APPROVER_EMAIL points at an existing account in your organization,
  //    that account is reused without creating a duplicate.
  const generatedTreasurerPassword = `${randomBytes(16).toString('base64url')}#Aa1`;
  const { item: treasurer, created: treasurerCreated } = await ensure(
    '/admin/users',
    (u) => u.email === treasurerEmail,
    {
      email: treasurerEmail,
      name: 'Jordan Alvarez',
      password: generatedTreasurerPassword,
      emailVerified: true,
    },
  );
  console.log(
    `[2/5] Test treasurer ${treasurer.email} — ${treasurerCreated ? 'created' : 'reused'}`,
  );

  // 3. Role `treasury-approver` with `jit.approve` permission, assigned to the treasurer.
  const { item: role, created: roleCreated } = await ensure(
    '/admin/roles',
    (r) => r.slug === 'treasury-approver',
    {
      name: 'Treasury Approver',
      slug: 'treasury-approver',
      description: 'Approves or denies supplier wire transfer requests from Wire Agent.',
    },
  );
  await call('PUT', `/admin/roles/${role.id}/permissions`, { permissions: ['jit.approve'] });
  const roleAdded = await assignUserToRole(role.id, treasurer.id);
  console.log(
    `[3/5] Role "${role.name}" (${role.slug}, jit.approve) — ${
      roleCreated ? 'created' : 'reused'
    }${roleAdded ? `; assigned to ${treasurer.email}` : `; ${treasurer.email} already assigned`}`,
  );

  // 4. Register Wire Agent:
  //    - Standing capability: `wires:plan` only (sending wires always requires approval).
  //    - `canActOnBehalfOfUsers: true`: required for phone push approvals (`require_approval`).
  //    - `dpopBoundAccessTokens: true`: every access token is bound to the agent's DPoP key.
  //    - Daily budget policy caps tokens, cost, and API calls per hour.
  const agentSettings = {
    description:
      'Plans Northwind Labs supplier wire transfers and requires treasurer approval before sending.',
    capabilities: ['wires:plan'],
    canActOnBehalfOfUsers: true,
    dpopBoundAccessTokens: true,
    budgetPolicy: AGENT_BUDGET_POLICY,
  };
  const { item: agent, created: agentCreated } = await ensure(
    '/admin/agents',
    (a) => a.name === 'Wire Agent',
    {
      name: 'Wire Agent',
      identityType: 'client_secret',
      ...agentSettings,
    },
  );
  const agentId = agent.agentId;

  // Keep capabilities, delegation switch, DPoP binding, budget, and owner aligned on re-runs.
  await call('PATCH', `/admin/agents/${agentId}`, {
    ...agentSettings,
    ownerId: String(owner.id),
  });
  await call('PUT', `/admin/agents/${agentId}/scopes`, { scopes: ['wires:plan'] });

  let agentSecret = agent.clientSecret;
  if (!agentSecret) {
    if (rotateSecrets || !isConfigured(process.env.AGENT_CLIENT_SECRET)) {
      const rotated = await call('POST', `/admin/agents/${agentId}/rotate-credentials`);
      agentSecret = rotated?.data?.clientSecret ?? rotated?.clientSecret;
      console.log(
        `[4/5] Agent "Wire Agent" (${agentId}) — reused (rotated client secret)`,
      );
    } else {
      agentSecret = process.env.AGENT_CLIENT_SECRET;
      console.log(
        `[4/5] Agent "Wire Agent" (${agentId}) — reused (kept existing AGENT_CLIENT_SECRET; pass --rotate to replace)`,
      );
    }
  } else {
    console.log(
      `[4/5] Agent "Wire Agent" (${agentId}) — created (wires:plan, DPoP, daily budget, acts for users)`,
    );
  }

  // 5a. Register the Payments API as a DPoP-protected resource (RFC 8707 audience).
  const resourceBody = {
    name: 'Payments API',
    description:
      'Executes Northwind Labs supplier wires after verifying DPoP proofs and RFC 9396 approvals.',
    resource_uri: paymentsResourceUri,
    endpoint_url: paymentsResourceUri,
    scopes_supported: ['wires:plan', 'wires:send'],
    basic_scopes: ['wires:plan'],
    require_dpop: true,
  };
  const { item: resource, created: resourceCreated } = await ensure(
    '/admin/mcp/servers',
    (s) => s.resource_uri === paymentsResourceUri,
    resourceBody,
  );
  const resourceId = resource.server_id;
  if (!resourceCreated) {
    await call('PATCH', `/admin/mcp/servers/${resourceId}`, {
      description: resourceBody.description,
      scopes_supported: resourceBody.scopes_supported,
      basic_scopes: resourceBody.basic_scopes,
      require_dpop: true,
    });
  }

  // 5b. Register a confidential OAuth client for the Payments API so it can call
  //     POST /oauth/introspect for live JIT token revocation checks.
  const { item: apiClient, created: apiClientCreated } = await ensure(
    '/admin/clients',
    (c) => c.name === 'Payments API',
    {
      name: 'Payments API',
      isConfidential: true,
      grantTypes: ['client_credentials'],
      scopes: ['wires:send'],
      accessTokenFormat: 'jwt',
    },
  );
  const apiClientId = apiClient.clientId ?? apiClient.client_id;
  let apiClientSecret = apiClient.secret;
  if (!apiClientSecret) {
    if (rotateSecrets || !isConfigured(process.env.PAYMENTS_API_CLIENT_SECRET)) {
      const rotated = await call('POST', `/admin/clients/${apiClientId}/rotate-secret`);
      apiClientSecret = rotated?.data?.secret ?? rotated?.secret;
    } else {
      apiClientSecret = process.env.PAYMENTS_API_CLIENT_SECRET;
    }
  }
  console.log(
    `[5/5] Payments API resource (${resourceId}, ${paymentsResourceUri}, require_dpop=true) — ${
      resourceCreated ? 'created' : 'reused'
    }; introspection client (${apiClientId}) — ${apiClientCreated ? 'created' : 'reused'}`,
  );

  printEnv({
    AGENT_CLIENT_ID: agentId,
    AGENT_CLIENT_SECRET: agentSecret,
    APPROVER_EMAIL: treasurer.email,
    PAYMENTS_API_URL: paymentsResourceUri,
    PAYMENTS_API_RESOURCE_URI: paymentsResourceUri,
    PAYMENTS_API_RESOURCE_ID: resourceId,
    PAYMENTS_API_CLIENT_ID: apiClientId,
    PAYMENTS_API_CLIENT_SECRET: apiClientSecret,
  });

  if (treasurerCreated) {
    console.log('\nTest treasurer sign-in (enroll the LumoAuth mobile app with this account):');
    console.log(`  Email:        ${treasurer.email}`);
    console.log(`  Account page: ${url}/orgs/${org}/account`);
    console.log('  (Reset the password in Users or set APPROVER_EMAIL to your own enrolled account.)');
  }

  console.log('\nUseful portal pages:');
  console.log(`  Agents:          ${portalUrl('agents')}`);
  console.log(`  Resources:       ${portalUrl('mcp-servers')}`);
  console.log(`  Approvals inbox: ${portalUrl('approvals')}`);
  console.log(`  Users:           ${portalUrl('users')}`);
  console.log(`  Audit logs:      ${portalUrl('audit-logs')}`);
}

main().catch((error) => {
  console.error(`\nSeed failed: ${error.message}`);
  process.exit(1);
});
