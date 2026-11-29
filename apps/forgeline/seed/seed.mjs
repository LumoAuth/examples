#!/usr/bin/env node
// Idempotent seed script for Forgeline (Northwind Labs internal developer platform).
//
// Creates every LumoAuth object Forgeline needs via the Admin API:
//   1. Custom OAuth scopes for the three internal services and the nightly job
//   2. Public OAuth application for the `forge` CLI (Device Grant + refresh tokens)
//   3. Confidential OAuth applications for the gateway and three service resources
//      (build-service, artifact-service, deploy-service) with token exchange enabled
//   4. Confidential M2M application for the nightly cleanup job (client_credentials, builds:prune)
//   5. Environment permissions (`deploy.staging`, `deploy.production`) and roles
//      (`deploy-staging`, `deploy-production`)
//   6. Optionally assigns `deploy-staging` (not `deploy-production`) to DEVELOPER_EMAIL
//
// Running this script twice creates no duplicates. Add `--rotate-secrets` to
// mint fresh one-time client secrets for existing confidential applications.
//
// Required API key scopes (create in portal -> API Keys):
//   admin:clients:read, admin:clients:write, admin:permissions:read,
//   admin:permissions:write, admin:roles:read, admin:roles:write
// Optional (only when DEVELOPER_EMAIL is set):
//   admin:users:read, admin:users:write

import {
  api,
  call,
  createFlowTracer,
  ensure,
  list,
  org,
  portalUrl,
  printEnv,
  requireAdminConfig,
  url,
} from './admin.mjs';

requireAdminConfig();

const rotateSecrets = process.argv.includes('--rotate-secrets');
const tracer = createFlowTracer('Forgeline seed');

// Logical RFC 8707 resource indicators (audiences) for the three services.
// LumoAuth requires absolute https:// URIs (or http://localhost) without fragments.
const RESOURCES = {
  gateway: process.env.GATEWAY_RESOURCE || 'https://gateway.forgeline.example.com',
  build: process.env.BUILD_SERVICE_RESOURCE || 'https://build.forgeline.example.com',
  artifact: process.env.ARTIFACT_SERVICE_RESOURCE || 'https://artifacts.forgeline.example.com',
  deploy: process.env.DEPLOY_SERVICE_RESOURCE || 'https://deploy.forgeline.example.com',
};

// ---------------------------------------------------------------------------
// 1. Custom OAuth scopes for Forgeline services and the nightly cleanup job
// ---------------------------------------------------------------------------
const desiredScopes = [
  { name: 'builds:run', description: 'Trigger a build in Forgeline build-service.' },
  { name: 'builds:prune', description: 'Prune expired build images in the nightly cleanup job.' },
  { name: 'artifacts:publish', description: 'Sign and publish a container image in Forgeline artifact-service.' },
  { name: 'deployments:write', description: 'Deploy a signed image in Forgeline deploy-service.' },
];

for (const scope of desiredScopes) {
  const { created } = await ensure('/admin/scopes', (s) => s.name === scope.name, scope);
  tracer.record({
    title: `${created ? 'Created' : 'Kept'} OAuth scope ${scope.name}`,
    method: created ? 'POST' : 'GET',
    url: `${api}/admin/scopes`,
    status: created ? 201 : 200,
    note: scope.description,
    docsHref: 'https://docs.lumoauth.dev/oauth/scopes',
  });
}

// ---------------------------------------------------------------------------
// 2. OAuth applications: CLI, Gateway, 3 service resources, Nightly Cleanup
// ---------------------------------------------------------------------------
async function ensureClient(spec) {
  const existing = (await list('/admin/clients')).find((c) => c.name === spec.name);
  let secret = null;
  if (!existing) {
    const created = await call('POST', '/admin/clients', spec);
    const client = created.data ?? created;
    secret = client.secret ?? null;
    tracer.record({
      title: `Created OAuth application "${spec.name}"`,
      method: 'POST',
      url: `${api}/admin/clients`,
      status: 201,
      note: `clientId=${client.clientId}, confidential=${spec.isConfidential}, tokenExchange=${Boolean(spec.tokenExchangeEnabled)}`,
      docsHref: 'https://docs.lumoauth.dev/oauth/clients',
    });
    return { client, secret, created: true };
  }

  // Keep grant types, scopes, format and token exchange in sync on re-runs.
  await call('PATCH', `/admin/clients/${existing.id}`, {
    grantTypes: spec.grantTypes,
    scopes: spec.scopes,
    accessTokenFormat: spec.accessTokenFormat,
    tokenExchangeEnabled: spec.tokenExchangeEnabled,
  });

  if (spec.isConfidential && rotateSecrets) {
    const rotated = await call('POST', `/admin/clients/${existing.id}/rotate-secret`);
    secret = (rotated.data ?? rotated).secret ?? null;
  }

  tracer.record({
    title: `Kept OAuth application "${spec.name}"`,
    method: 'PATCH',
    url: `${api}/admin/clients/${existing.id}`,
    status: 200,
    note: `clientId=${existing.clientId}${secret ? ' (rotated client secret)' : ' (existing secret kept)'}`,
    docsHref: 'https://docs.lumoauth.dev/oauth/clients',
  });
  return { client: existing, secret, created: false };
}

// Public CLI application (RFC 8628 device code + refresh tokens, no client secret).
const cliApp = await ensureClient({
  name: 'Forgeline CLI',
  isConfidential: false,
  grantTypes: ['urn:ietf:params:oauth:grant-type:device_code', 'refresh_token'],
  scopes: ['openid', 'profile', 'email', 'builds:run', 'artifacts:publish', 'deployments:write'],
  accessTokenFormat: 'jwt',
  tokenExchangeEnabled: false,
});

// Confidential Gateway application: introspects opaque tokens and exchanges into build-service.
const gatewayApp = await ensureClient({
  name: 'Forgeline Gateway',
  isConfidential: true,
  grantTypes: ['urn:ietf:params:oauth:grant-type:device_code', 'refresh_token', 'client_credentials'],
  scopes: ['openid', 'profile', 'email', 'builds:run', 'artifacts:publish', 'deployments:write'],
  accessTokenFormat: 'jwt',
  tokenExchangeEnabled: true,
});

// Three internal service applications representing the 3 OAuth resource boundaries.
const buildApp = await ensureClient({
  name: 'Forgeline Build Service (build-service)',
  isConfidential: true,
  grantTypes: ['client_credentials'],
  scopes: ['builds:run', 'artifacts:publish', 'deployments:write'],
  accessTokenFormat: 'jwt',
  tokenExchangeEnabled: true,
});

const artifactApp = await ensureClient({
  name: 'Forgeline Artifact Service (artifact-service)',
  isConfidential: true,
  grantTypes: ['client_credentials'],
  scopes: ['artifacts:publish', 'deployments:write'],
  accessTokenFormat: 'jwt',
  tokenExchangeEnabled: true,
});

const deployApp = await ensureClient({
  name: 'Forgeline Deploy Service (deploy-service)',
  isConfidential: true,
  grantTypes: ['client_credentials'],
  scopes: ['deployments:write'],
  accessTokenFormat: 'jwt',
  tokenExchangeEnabled: false,
});

// Confidential M2M application for the nightly build cleanup job (one scope only).
const cleanupApp = await ensureClient({
  name: 'Forgeline Nightly Cleanup',
  isConfidential: true,
  grantTypes: ['client_credentials'],
  scopes: ['builds:prune'],
  accessTokenFormat: 'jwt',
  tokenExchangeEnabled: false,
});

// ---------------------------------------------------------------------------
// 3. Environment permissions and roles (deploy-staging, deploy-production)
// ---------------------------------------------------------------------------
const desiredPermissions = [
  {
    name: 'Deploy to staging',
    slug: 'deploy.staging',
    description: 'Deploy a verified Forgeline artifact to the staging cluster.',
    resource: 'deployment',
    action: 'staging',
  },
  {
    name: 'Deploy to production',
    slug: 'deploy.production',
    description: 'Deploy a verified Forgeline artifact to the production cluster.',
    resource: 'deployment',
    action: 'production',
  },
];

for (const perm of desiredPermissions) {
  const { created } = await ensure('/admin/permissions', (p) => p.slug === perm.slug, perm);
  tracer.record({
    title: `${created ? 'Created' : 'Kept'} permission ${perm.slug}`,
    method: created ? 'POST' : 'GET',
    url: `${api}/admin/permissions`,
    status: created ? 201 : 200,
    note: perm.description,
    docsHref: 'https://docs.lumoauth.dev/api-reference/permissions',
  });
}

const desiredRoles = [
  {
    name: 'Deploy Staging',
    slug: 'deploy-staging',
    description: 'Allows developers to deploy releases to staging.',
    permissions: ['deploy.staging'],
  },
  {
    name: 'Deploy Production',
    slug: 'deploy-production',
    description: 'Allows release engineers to deploy releases to staging and production.',
    permissions: ['deploy.staging', 'deploy.production'],
  },
];

const rolesBySlug = new Map();
for (const spec of desiredRoles) {
  const { item: role, created } = await ensure('/admin/roles', (r) => r.slug === spec.slug, {
    name: spec.name,
    slug: spec.slug,
    description: spec.description,
  });
  await call('PUT', `/admin/roles/${role.id}/permissions`, { permissions: spec.permissions });
  rolesBySlug.set(spec.slug, role);
  tracer.record({
    title: `${created ? 'Created' : 'Kept'} role ${spec.slug}`,
    method: 'PUT',
    url: `${api}/admin/roles/${role.id}/permissions`,
    status: 200,
    note: `Permissions: ${spec.permissions.join(', ')}`,
    docsHref: 'https://docs.lumoauth.dev/api-reference/roles',
  });
}

// ---------------------------------------------------------------------------
// 4. Optional developer role assignment for the walkthrough
// ---------------------------------------------------------------------------
const developerEmail = (process.env.DEVELOPER_EMAIL || '').trim();
if (developerEmail) {
  const users = await list(`/admin/users?search=${encodeURIComponent(developerEmail)}`);
  const dev = users.find((u) => (u.email || '').toLowerCase() === developerEmail.toLowerCase());
  if (!dev) {
    tracer.record({
      title: `Developer ${developerEmail} not found`,
      state: 'info',
      note: `Create or sign up ${developerEmail} in ${portalUrl('users')}, then re-run npm run seed to grant deploy-staging.`,
      docsHref: 'https://docs.lumoauth.dev/api-reference/users',
    });
  } else {
    const existingRoles = (await call('GET', `/admin/users/${dev.id}/roles`)).data ?? [];
    if (!existingRoles.some((r) => r.slug === 'deploy-staging')) {
      await call('POST', `/admin/users/${dev.id}/roles`, { roleSlug: 'deploy-staging' });
    }
    tracer.record({
      title: `Assigned deploy-staging to ${developerEmail}`,
      method: 'POST',
      url: `${api}/admin/users/${dev.id}/roles`,
      status: 200,
      note: 'Left deploy-production unassigned so Step 3 of the walkthrough shows the 403 refusal.',
      docsHref: 'https://docs.lumoauth.dev/api-reference/roles',
    });
  }
}

tracer.summary();

// ---------------------------------------------------------------------------
// 5. Print .env additions, resource indicator notes, and CI API key guide
// ---------------------------------------------------------------------------
printEnv(
  {
    LUMOAUTH_URL: url,
    LUMOAUTH_ORG_ID: org,
    FORGE_CLI_CLIENT_ID: cliApp.client.clientId,
    GATEWAY_CLIENT_ID: gatewayApp.client.clientId,
    ...(gatewayApp.secret ? { GATEWAY_CLIENT_SECRET: gatewayApp.secret } : {}),
    BUILD_SERVICE_CLIENT_ID: buildApp.client.clientId,
    ...(buildApp.secret ? { BUILD_SERVICE_CLIENT_SECRET: buildApp.secret } : {}),
    ARTIFACT_SERVICE_CLIENT_ID: artifactApp.client.clientId,
    ...(artifactApp.secret ? { ARTIFACT_SERVICE_CLIENT_SECRET: artifactApp.secret } : {}),
    DEPLOY_SERVICE_CLIENT_ID: deployApp.client.clientId,
    CLEANUP_CLIENT_ID: cleanupApp.client.clientId,
    ...(cleanupApp.secret ? { CLEANUP_CLIENT_SECRET: cleanupApp.secret } : {}),
    GATEWAY_RESOURCE: RESOURCES.gateway,
    BUILD_SERVICE_RESOURCE: RESOURCES.build,
    ARTIFACT_SERVICE_RESOURCE: RESOURCES.artifact,
    DEPLOY_SERVICE_RESOURCE: RESOURCES.deploy,
  },
  '# Add these values to your .env file:',
);

const missingSecrets = [gatewayApp, buildApp, artifactApp, cleanupApp].filter((a) => !a.secret);
if (missingSecrets.length > 0) {
  console.log('\n# Note: client secrets are shown once at creation. Re-run `npm run seed -- --rotate-secrets` if you need new ones.');
}

console.log(`
# Optional: pin allowed RFC 8707 Resource Indicators in the portal:
#   ${portalUrl('applications')}
#   - Forgeline Gateway          -> ${RESOURCES.build}
#   - Forgeline Build Service    -> ${RESOURCES.artifact}
#   - Forgeline Artifact Service -> ${RESOURCES.deploy}
#   - Forgeline Nightly Cleanup  -> ${RESOURCES.build}
#
# CI API key (for deploy-service/src/ci-sync.mjs and .github/workflows/sandbox-config.yml):
#   LumoAuth creates organization API keys in the portal (never via Admin API).
#   Open: ${portalUrl('api-keys')}
#   Create a key with these scopes:
#     admin:clients:read, admin:clients:write,
#     admin:permissions:read, admin:permissions:write,
#     admin:roles:read, admin:roles:write,
#     admin:settings:read, admin:settings:write,
#     authz:check
`);
