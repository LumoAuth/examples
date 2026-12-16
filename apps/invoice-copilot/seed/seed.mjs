#!/usr/bin/env node
// Idempotent seed script for Invoice Copilot.
//
// Creates every LumoAuth resource that the application needs:
//   1. MCP server "Invoices" (http://localhost:3101/mcp)
//   2. Application "Invoices MCP server": the server checks with it that an approval is still live
//   3. Agent "Invoice Copilot" with capability `invoices:read`
//   4. Agent owner account (maya.chen@example.com) so you can approve requests in the portal
//   5. Role "Finance Approver" (`finance-approver`) with permission `jit.approve`
//
// Run it again at any time — existing resources are reused with no duplicates:
//   npm run seed
// Pass --rotate to generate fresh client secrets for the agent and the application.
import { randomBytes } from 'node:crypto';
import {
  call,
  ensure,
  isConfigured,
  list,
  portalUrl,
  printEnv,
  requireSeedConfig,
} from './admin.mjs';

requireSeedConfig();

const rotateSecret = process.argv.includes('--rotate');
const resourceUri = (process.env.MCP_RESOURCE_URI || 'http://localhost:3101/mcp').replace(/\/+$/, '');

async function main() {
  console.log(`Seeding Invoice Copilot resources in ${portalUrl()}...\n`);

  // 1. Register the "Invoices" MCP server.
  //    basic_scopes contains only `invoices:read`, so unauthenticated 401 challenges
  //    advertise least-privilege read access first.
  const { item: mcpServer, created: serverCreated } = await ensure(
    '/admin/mcp/servers',
    (s) => s.resource_uri === resourceUri,
    {
      name: 'Invoices',
      description: 'Lists, inspects, and refunds Northwind Labs invoices.',
      resource_uri: resourceUri,
      endpoint_url: resourceUri,
      scopes_supported: ['mcp:read', 'mcp:write', 'invoices:read', 'invoices:refund'],
      basic_scopes: ['invoices:read'],
      require_dpop: false,
    },
  );
  const serverId = mcpServer.server_id;
  console.log(
    `[1/5] MCP server "${mcpServer.name}" (${serverId}) — ${serverCreated ? 'created' : 'reused'}`,
  );

  // 2. Register a confidential application for the MCP server. It holds no access of its
  //    own: the server uses it for POST /oauth/introspect before each approved refund.
  const { item: app, created: appCreated } = await ensure(
    '/admin/clients',
    (c) => c.name === 'Invoices MCP server',
    {
      name: 'Invoices MCP server',
      isConfidential: true,
      grantTypes: ['client_credentials'],
      scopes: [],
    },
  );
  const appId = app.clientId;
  let appSecret = app.secret;
  let appNote = 'created';
  if (!appSecret) {
    if (rotateSecret || !isConfigured(process.env.MCP_CLIENT_SECRET)) {
      const rotated = await call('POST', `/admin/clients/${appId}/rotate-secret`);
      appSecret = rotated?.data?.secret ?? rotated?.secret;
      appNote = 'reused (rotated client secret)';
    } else {
      appSecret = process.env.MCP_CLIENT_SECRET;
      appNote = 'reused (kept existing MCP_CLIENT_SECRET)';
    }
  }
  console.log(`[2/5] Application "${app.name}" (${appId}) — ${appNote}`);

  // 3. Register the "Invoice Copilot" agent with `invoices:read` only.
  //    Refunds are deliberately omitted so the Ask API denies them and triggers
  //    a just-in-time human approval request.
  const { item: agent, created: agentCreated } = await ensure(
    '/admin/agents',
    (a) => a.name === 'Invoice Copilot',
    {
      name: 'Invoice Copilot',
      description: 'Reads Northwind Labs invoices and requests approval before issuing refunds.',
      identityType: 'client_secret',
      capabilities: ['invoices:read'],
    },
  );
  const agentId = agent.agentId;

  if (!agentCreated) {
    // Keep the capability set aligned on repeated runs.
    await call('PUT', `/admin/agents/${agentId}/scopes`, { scopes: ['invoices:read'] });
  }

  let agentSecret = agent.clientSecret;
  if (!agentSecret) {
    if (rotateSecret || !isConfigured(process.env.AGENT_CLIENT_SECRET)) {
      const rotated = await call('POST', `/admin/agents/${agentId}/rotate-credentials`);
      agentSecret = rotated?.data?.clientSecret ?? rotated?.clientSecret;
      console.log(
        `[3/5] Agent "${agent.name}" (${agentId}) — reused (rotated client secret)`,
      );
    } else {
      agentSecret = process.env.AGENT_CLIENT_SECRET;
      console.log(
        `[3/5] Agent "${agent.name}" (${agentId}) — reused (kept existing AGENT_CLIENT_SECRET; pass --rotate to replace)`,
      );
    }
  } else {
    console.log(`[3/5] Agent "${agent.name}" (${agentId}) — created`);
  }

  // 4. Assign a fictional owner (Maya Chen) so the developer signed into the portal
  //    can approve Invoice Copilot's refund requests. LumoAuth prevents an agent's own
  //    owner from approving its JIT requests (separation of duties).
  const { item: owner, created: ownerCreated } = await ensure(
    '/admin/users',
    (u) => u.email === 'maya.chen@example.com',
    {
      email: 'maya.chen@example.com',
      name: 'Maya Chen',
      // Nobody signs in as this fictional owner account.
      password: `${randomBytes(18).toString('base64url')}#Aa1`,
      emailVerified: true,
    },
  );
  if (agent.ownerId !== owner.id) {
    await call('PATCH', `/admin/agents/${agentId}`, { ownerId: owner.id });
  }
  console.log(
    `[4/5] Agent owner ${owner.email} — ${ownerCreated ? 'created and assigned' : 'assigned'}`,
  );

  // 5. Create the `finance-approver` role with permission `jit.approve`.
  const { item: role, created: roleCreated } = await ensure(
    '/admin/roles',
    (r) => r.slug === 'finance-approver',
    {
      name: 'Finance Approver',
      slug: 'finance-approver',
      description: 'Approves or denies refund requests from Invoice Copilot in the approvals inbox.',
    },
  );
  await call('PUT', `/admin/roles/${role.id}/permissions`, { permissions: ['jit.approve'] });
  console.log(
    `[5/5] Role "${role.name}" (${role.slug}, permission jit.approve) — ${roleCreated ? 'created' : 'reused'}`,
  );

  // Optionally assign APPROVER_EMAIL to the `finance-approver` role.
  const approverEmail = (process.env.APPROVER_EMAIL || '').trim();
  if (approverEmail) {
    const users = await list('/admin/users');
    const approver = users.find((u) => u.email === approverEmail);
    if (!approver) {
      console.warn(`  ! APPROVER_EMAIL "${approverEmail}" was not found in this organization.`);
    } else {
      const assigned = await list(`/admin/roles/${role.id}/users`);
      const alreadyAssigned = assigned.some((u) => u.id === approver.id || u.userId === approver.id);
      if (!alreadyAssigned) {
        await call('POST', `/admin/roles/${role.id}/users`, { userId: approver.id });
        console.log(`  + Assigned ${approverEmail} to role "${role.slug}".`);
      } else {
        console.log(`  = ${approverEmail} already holds role "${role.slug}".`);
      }
    }
  }

  printEnv({
    LUMOAUTH_MCP_SERVER_ID: serverId,
    MCP_CLIENT_ID: appId,
    MCP_CLIENT_SECRET: appSecret,
    AGENT_CLIENT_ID: agentId,
    AGENT_CLIENT_SECRET: agentSecret,
    MCP_URL: resourceUri,
  });

  console.log('\nUseful portal pages:');
  console.log(`  Agents:          ${portalUrl('agents')}`);
  console.log(`  MCP servers:     ${portalUrl('mcp-servers')}`);
  console.log(`  Applications:    ${portalUrl('applications')}`);
  console.log(`  Roles:           ${portalUrl('roles')}`);
  console.log(`  Approvals inbox: ${portalUrl('approvals')}`);
  console.log(`  Audit logs:      ${portalUrl('audit-logs')}`);
}

main().catch((error) => {
  console.error(`\nSeed failed: ${error.message}`);
  process.exit(1);
});
