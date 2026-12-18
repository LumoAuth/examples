#!/usr/bin/env node
// Idempotent seed script for Toolshed.
//
// Creates every LumoAuth resource that Toolshed needs via the Admin API:
//   - Two fictional Northwind Labs users (agent owner and developer)
//   - One confidential OAuth client (`mcp:authorize`) shared by the MCP servers
//   - One public OAuth client (PKCE) for `npm run developer`
//   - Three registered MCP servers behind the single gateway address:
//       1. Toolshed Warehouse       (DPoP off — Claude Code / Cursor friendly)
//       2. Toolshed Issues          (DPoP required — scope step-up + JIT + Vault)
//       3. Toolshed Vendor Legacy   (DPoP off — protected by proxy / ext-authz)
//   - Two RFC 9396 authorization details types for JIT-approved tools
//   - Three agents: Release Agent, Developer Helper Agent, and Issues Vault Agent
//   - Per-tool Zanzibar relationship tuples for the two agents and for the developer
//     (PUT /admin/mcp/servers/:id/grants/:agentId and .../grants/users/:userId)
//
// Running this script a second time updates policies in place and creates no duplicates.
//
//   npm run seed
//
// Pass --rotate-secrets to force rotating existing client/agent secrets.

import { randomBytes } from 'node:crypto';
import { ApiError, call, ensure, org, portalUrl, printEnv, requireAdminConfig, url } from './admin.mjs';

requireAdminConfig();

const rotateSecrets = process.argv.includes('--rotate-secrets');
const gatewayUrl = (process.env.GATEWAY_PUBLIC_URL || 'http://localhost:8080').replace(/\/+$/, '');
const ownerEmail = process.env.AGENT_OWNER_EMAIL || 'priya.patel@northwind-labs.example.com';
const developerEmail = process.env.DEVELOPER_EMAIL || 'alex.rivera@northwind-labs.example.com';

const warehouseUri = `${gatewayUrl}/warehouse/mcp`;
const issuesUri = `${gatewayUrl}/issues/mcp`;
const vendorUri = `${gatewayUrl}/vendor/mcp`;

console.log(`Seeding Toolshed in organization "${org}" (${url})...`);
console.log(`Gateway entry address: ${gatewayUrl}\n`);

// 1. Two fictional people. Priya owns the agents: the owner of an agent cannot
//    approve its requests, so you can approve them in the portal yourself.
//    Alex signs in to the Warehouse server with `npm run developer`.
const owner = await person('Priya Patel', ownerEmail);
const developer = await person('Alex Rivera', developerEmail);

// 2. Confidential OAuth client for per-tool Zanzibar checks (mcp:authorize).
//    The MCP servers ask LumoAuth as themselves, never forwarding the caller's token.
const { item: authorizerClient, created: authzClientCreated } = await ensure(
  '/admin/clients',
  (c) => c.name === 'Toolshed MCP Authorizer',
  {
    name: 'Toolshed MCP Authorizer',
    description: 'Calls /mcp/servers/{id}/tools/authorize for Toolshed MCP servers.',
    grantTypes: ['client_credentials'],
    scopes: ['mcp:authorize'],
    isConfidential: true,
  },
);
let authorizerSecret = authorizerClient.secret || process.env.LUMOAUTH_MCP_CLIENT_SECRET || '';
if (!authorizerSecret || rotateSecrets) {
  authorizerSecret = (await call('POST', `/admin/clients/${authorizerClient.clientId}/rotate-secret`)).data.secret;
}
console.log(
  `Tool-authorizer client (${authzClientCreated ? 'created' : 'existing'}): ${authorizerClient.clientId}`,
);

// 3. Public PKCE OAuth client for local developer MCP clients that do not use CIMD.
const { item: devClient, created: devClientCreated } = await ensure(
  '/admin/clients',
  (c) => c.name === 'Toolshed Developer CLI',
  {
    name: 'Toolshed Developer CLI',
    description: 'Public PKCE client for developers connecting to Toolshed MCP servers.',
    isConfidential: false,
    redirectUris: ['http://localhost:8765/callback'],
    scopes: [
      'openid',
      'profile',
      'email',
      'offline_access',
      'warehouse:read',
      'warehouse:query',
      'warehouse:admin',
      'issues:read',
      'issues:write',
      'vendor:read',
    ],
  },
);
console.log(`Developer PKCE client (${devClientCreated ? 'created' : 'existing'}): ${devClient.clientId}`);

// 4. Register (and keep in sync) the three MCP servers.
async function ensureMcpServer(spec) {
  const { item, created } = await ensure('/admin/mcp/servers', (s) => s.resource_uri === spec.resource_uri, spec);
  if (!created) {
    const { resource_uri: _immutable, ...updates } = spec;
    const patched = await call('PATCH', `/admin/mcp/servers/${item.server_id}`, updates);
    return { server: patched.data ?? item, created: false };
  }
  return { server: item, created: true };
}

const { server: warehouseServer, created: whCreated } = await ensureMcpServer({
  name: 'Toolshed Warehouse',
  description: 'Northwind Labs internal data warehouse. Leaves DPoP off so Claude Code and Cursor can connect.',
  resource_uri: warehouseUri,
  endpoint_url: warehouseUri,
  scopes_supported: ['warehouse:read', 'warehouse:query', 'warehouse:admin'],
  basic_scopes: ['warehouse:read', 'warehouse:query'],
  scope_descriptions: {
    'warehouse:read': 'List warehouse tables and inspect column schemas.',
    'warehouse:query': 'Run read-only SQL queries against analytics tables.',
    'warehouse:admin': 'Perform staging table maintenance with just-in-time approval.',
  },
  tool_authorizer_client_ids: [authorizerClient.clientId],
  require_dpop: false,
});
console.log(
  `MCP server 1 (${whCreated ? 'created' : 'updated'}): ${warehouseServer.server_id} -> ${warehouseUri} (require_dpop=false)`,
);

const { server: issuesServer, created: issCreated } = await ensureMcpServer({
  name: 'Toolshed Issues',
  description: 'Northwind Labs issue tracker. Requires DPoP-bound tokens, scope step-up on writes, and JIT approval for project deletion.',
  resource_uri: issuesUri,
  endpoint_url: issuesUri,
  scopes_supported: ['issues:read', 'issues:write'],
  // The 401 challenge advertises only issues:read; calling close_issue or create_issue
  // without issues:write triggers a 403 insufficient_scope step-up.
  basic_scopes: ['issues:read'],
  scope_descriptions: {
    'issues:read': 'List and inspect Northwind Labs engineering issues.',
    'issues:write': 'File, update, and close engineering issues.',
  },
  tool_authorizer_client_ids: [authorizerClient.clientId],
  require_dpop: true,
});
console.log(
  `MCP server 2 (${issCreated ? 'created' : 'updated'}): ${issuesServer.server_id} -> ${issuesUri} (require_dpop=true)`,
);

const { server: vendorServer, created: venCreated } = await ensureMcpServer({
  name: 'Toolshed Vendor Legacy',
  description: 'Unchanged legacy vendor catalog MCP server protected by lumoauth secure and Envoy ext-authz.',
  resource_uri: vendorUri,
  endpoint_url: vendorUri,
  scopes_supported: ['vendor:read'],
  basic_scopes: ['vendor:read'],
  scope_descriptions: {
    'vendor:read': 'Read vendor contracts and service level agreements.',
  },
  tool_authorizer_client_ids: [authorizerClient.clientId],
  require_dpop: false,
});
console.log(
  `MCP server 3 (${venCreated ? 'created' : 'updated'}): ${vendorServer.server_id} -> ${vendorUri} (require_dpop=false)`,
);

// 5. Register RFC 9396 authorization details types for JIT-approved destructive tools.
async function ensureAuthDetailsType(spec) {
  try {
    const { item, created } = await ensure(
      '/admin/authorization-details-types',
      (t) => t.type === spec.type,
      spec,
    );
    console.log(`Authorization details type (${created ? 'created' : 'existing'}): ${item.type}`);
  } catch (error) {
    if (error instanceof ApiError && (error.status === 403 || error.status === 409)) {
      console.warn(`WARN  Skipped authorization details type "${spec.type}": ${error.message}`);
    } else {
      throw error;
    }
  }
}

await ensureAuthDetailsType({
  type: 'warehouse_maintenance',
  name: 'Warehouse maintenance',
  description: 'Just-in-time approval to drop a named staging table in the Northwind Labs warehouse.',
  allowedFields: ['actions', 'identifier'],
  allowedActions: ['drop_table'],
});

await ensureAuthDetailsType({
  type: 'project_deletion',
  name: 'Project deletion',
  description: 'Just-in-time approval to permanently delete a named issue tracker project.',
  allowedFields: ['actions', 'identifier'],
  allowedActions: ['delete'],
});

// 6. Register the three agents:
//    a) Release Agent — calls Issues with DPoP-bound tokens, has narrow Warehouse grants
//    b) Developer Helper Agent — mirrors the developer tool set for live tool-list comparison
//    c) Issues Server Vault Agent — acts on behalf of users when fetching Token Vault tokens
async function ensureAgent(name, body, envSecretVar) {
  const { item, created } = await ensure('/admin/agents', (a) => a.name === name, { name, ...body });
  let secret = item.clientSecret || process.env[envSecretVar] || '';
  if (!secret || rotateSecrets) {
    secret = (await call('POST', `/admin/agents/${item.agentId}/rotate-credentials`)).data.clientSecret;
  }
  return { agent: item, secret, created };
}

// The Release Agent may hold the scope warehouse:query, but it has no grant for
// run_query: the tool grants decide. It may act for people (`npm run delegate`).
const releaseCapabilities = ['warehouse:read', 'warehouse:query', 'issues:read', 'issues:write', 'vendor:read'];
const { agent: releaseAgent, secret: releaseSecret, created: relCreated } = await ensureAgent(
  'Toolshed Release Agent',
  {
    description: 'Files and closes release issues with DPoP-bound tokens. Metadata tools only on Warehouse.',
    identityType: 'client_secret',
    capabilities: releaseCapabilities,
    canActOnBehalfOfUsers: true,
  },
  'RELEASE_AGENT_CLIENT_SECRET',
);
await call('PATCH', `/admin/agents/${releaseAgent.agentId}`, {
  capabilities: releaseCapabilities,
  canActOnBehalfOfUsers: true,
  ownerId: String(owner.id),
});
console.log(
  `Release Agent (${relCreated ? 'created' : 'updated'}): ${releaseAgent.agentId} (owner=${owner.email}, canActOnBehalfOfUsers=true)`,
);

const { agent: devAgent, secret: devAgentSecret, created: devAgCreated } = await ensureAgent(
  'Toolshed Developer Helper',
  {
    description: 'Developer comparison identity with full Warehouse analytics and Vendor SLA tool grants.',
    identityType: 'client_secret',
    capabilities: ['warehouse:read', 'warehouse:query', 'warehouse:admin', 'issues:read', 'vendor:read'],
  },
  'DEVELOPER_AGENT_CLIENT_SECRET',
);
await call('PATCH', `/admin/agents/${devAgent.agentId}`, {
  capabilities: ['warehouse:read', 'warehouse:query', 'warehouse:admin', 'issues:read', 'vendor:read'],
  ownerId: String(owner.id),
});
console.log(`Developer Helper Agent (${devAgCreated ? 'created' : 'updated'}): ${devAgent.agentId}`);

const { agent: issuesVaultAgent, secret: issuesVaultSecret, created: vaultAgCreated } = await ensureAgent(
  'Toolshed Issues Server',
  {
    description: 'Issues MCP server identity that fetches user-delegated tracker tokens from Token Vault.',
    identityType: 'client_secret',
    capabilities: ['issues:read', 'issues:write'],
    canActOnBehalfOfUsers: true,
  },
  'ISSUES_AGENT_CLIENT_SECRET',
);
console.log(
  `Issues Server Vault Agent (${vaultAgCreated ? 'created' : 'updated'}): ${issuesVaultAgent.agentId} (canActOnBehalfOfUsers=true)`,
);

// 7. Write Zanzibar relationship tuples for per-tool access via the MCP grants API.
//    LumoAuth stores each grant as: mcp_tool:<server_id>/<tool>#invoke@agent:<agent_id>.
//    Every tool is denied until granted.
const grantsPlan = [
  {
    label: 'Warehouse <- Release Agent (metadata only)',
    serverId: warehouseServer.server_id,
    agentId: releaseAgent.agentId,
    tools: ['whoami', 'list_tables', 'describe_table'],
  },
  {
    label: 'Warehouse <- Developer Helper (queries + staging maintenance)',
    serverId: warehouseServer.server_id,
    agentId: devAgent.agentId,
    tools: ['whoami', 'list_tables', 'describe_table', 'run_query', 'drop_staging_table'],
  },
  {
    label: 'Issues <- Release Agent (read, write, JIT project deletion)',
    serverId: issuesServer.server_id,
    agentId: releaseAgent.agentId,
    tools: ['whoami', 'list_issues', 'create_issue', 'close_issue', 'delete_project'],
  },
  {
    label: 'Issues <- Developer Helper (read + close, no project deletion)',
    serverId: issuesServer.server_id,
    agentId: devAgent.agentId,
    tools: ['whoami', 'list_issues', 'create_issue', 'close_issue'],
  },
  {
    label: 'Vendor Legacy <- Release Agent (catalog and contracts only)',
    serverId: vendorServer.server_id,
    agentId: releaseAgent.agentId,
    tools: ['whoami', 'list_vendors', 'get_contract'],
  },
  {
    label: 'Vendor Legacy <- Developer Helper (catalog, contracts, and SLA checks)',
    serverId: vendorServer.server_id,
    agentId: devAgent.agentId,
    tools: ['whoami', 'list_vendors', 'get_contract', 'check_sla'],
  },
];

let fgaUnavailable = false;
for (const entry of grantsPlan) {
  try {
    await call('PUT', `/admin/mcp/servers/${entry.serverId}/grants/${entry.agentId}`, {
      tools: entry.tools,
    });
    console.log(`Zanzibar grants set: ${entry.label} -> [${entry.tools.join(', ')}]`);
  } catch (error) {
    if (error instanceof ApiError && error.status === 403) {
      fgaUnavailable = true;
      console.warn(`WARN  Could not write grants for ${entry.label}: ${error.message}`);
    } else {
      throw error;
    }
  }
}

// 8. Give Alex Rivera tools of his own: four Warehouse tools and the Vendor SLA
//    check. A person needs grants as an agent does:
//    mcp_tool:<server_id>/<tool>#invoke@user:<user_id>.
const developerPlan = [
  { label: 'Warehouse <- Alex Rivera', serverId: warehouseServer.server_id, tools: ['whoami', 'list_tables', 'describe_table', 'run_query'] },
  { label: 'Vendor Legacy <- Alex Rivera', serverId: vendorServer.server_id, tools: ['whoami', 'list_vendors', 'get_contract', 'check_sla'] },
];
for (const entry of developerPlan) {
  try {
    await call('PUT', `/admin/mcp/servers/${entry.serverId}/grants/users/${developer.id}`, { tools: entry.tools });
    console.log(`Zanzibar grants set: ${entry.label} -> [${entry.tools.join(', ')}]`);
  } catch (error) {
    if (error instanceof ApiError && error.status === 403) {
      fgaUnavailable = true;
      console.warn(`WARN  Could not write grants for ${entry.label}: ${error.message}`);
    } else {
      throw error;
    }
  }
}

if (fgaUnavailable) {
  console.warn('\nFine-grained authorization returned 403 on tool grants.');
  console.warn('Check that your plan includes fine-grained authorization in the plans matrix:');
  console.warn('  https://docs.lumoauth.dev/pricing-matrix');
}


if (!process.env.TRACKER_CONNECTION_ID) {
  console.log('\nOptional: connect your own issue tracker through Token Vault. The built-in sample tracker works without it.');
  console.log('   LumoAuth has no Admin API endpoint to create Token Vault connections.');
  console.log(`   Create one in the portal at: ${portalUrl('agents')} -> Connections -> Add connection`);
  console.log('   - Provider template: GitHub (or your custom OAuth tracker)');
  console.log('   - Whose account is used: User-delegated');
  console.log(`   - Permitted agents: Toolshed Issues Server (${issuesVaultAgent.agentId})`);
  console.log('   - Paste the resulting conn_... ID into TRACKER_CONNECTION_ID in .env');
  console.log(`   - Link your account at ${url}/account/connections`);
} else {
  console.log(`\nIssue tracker Token Vault connection configured: ${process.env.TRACKER_CONNECTION_ID}`);
}

printEnv({
  WAREHOUSE_MCP_SERVER_ID: warehouseServer.server_id,
  ISSUES_MCP_SERVER_ID: issuesServer.server_id,
  VENDOR_MCP_SERVER_ID: vendorServer.server_id,
  LUMOAUTH_MCP_CLIENT_ID: authorizerClient.clientId,
  LUMOAUTH_MCP_CLIENT_SECRET: authorizerSecret,
  DEVELOPER_MCP_CLIENT_ID: devClient.clientId,
  RELEASE_AGENT_CLIENT_ID: releaseAgent.agentId,
  RELEASE_AGENT_CLIENT_SECRET: releaseSecret,
  DEVELOPER_AGENT_CLIENT_ID: devAgent.agentId,
  DEVELOPER_AGENT_CLIENT_SECRET: devAgentSecret,
  ISSUES_AGENT_CLIENT_ID: issuesVaultAgent.agentId,
  ISSUES_AGENT_CLIENT_SECRET: issuesVaultSecret,
});

async function person(name, email) {
  const password = `${randomBytes(12).toString('base64url')}-Aa1`;
  const { item, created } = await ensure('/admin/users', (u) => u.email === email, {
    email,
    name,
    password,
    emailVerified: true,
  });
  console.log(created ? `${name} (created): ${email}  password, shown once: ${password}` : `${name} (found): ${email}`);
  return item;
}
