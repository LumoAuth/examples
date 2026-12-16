#!/usr/bin/env node
// Creates everything that Forgeline needs, through the Admin API:
//
//   1. Four OAuth scopes
//   2. The application of the gateway (device authorization grant, refresh
//      tokens, token exchange) and the application of the nightly job
//      (client credentials, builds:prune only)
//   3. Two permissions and two roles for the environments
//   4. A developer account that holds the role deploy-staging
//
// A second run creates no duplicates. A client secret that .env lacks is
// rotated, because LumoAuth shows a secret only once.
//
// API key scopes: admin:clients:*, admin:permissions:*, admin:roles:*, admin:users:*

import crypto from 'node:crypto';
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

const tracer = createFlowTracer('Forgeline seed');

// ---------------------------------------------------------------------------
// 1. Scopes
// ---------------------------------------------------------------------------
const desiredScopes = [
  { name: 'builds:run', description: 'Run a build in build-service.' },
  { name: 'builds:prune', description: 'Prune old builds in build-service.' },
  { name: 'artifacts:publish', description: 'Publish an image in artifact-service.' },
  { name: 'deployments:write', description: 'Deploy an image in deploy-service.' },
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
// 2. Applications
// ---------------------------------------------------------------------------
async function ensureClient(spec, savedSecret) {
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

  if (!savedSecret) {
    const rotated = await call('POST', `/admin/clients/${existing.id}/rotate-secret`);
    secret = (rotated.data ?? rotated).secret ?? null;
  }

  tracer.record({
    title: `Kept OAuth application "${spec.name}"`,
    method: 'PATCH',
    url: `${api}/admin/clients/${existing.id}`,
    status: 200,
    note: `clientId=${existing.clientId}${secret ? ' (new client secret)' : ' (secret in .env kept)'}`,
    docsHref: 'https://docs.lumoauth.dev/oauth/clients',
  });
  return { client: existing, secret, created: false };
}

// The gateway signs developers in for the CLI and exchanges their tokens. An
// exchange needs a confidential application, and LumoAuth exchanges a token
// only for the application that the token was issued to.
const gatewayApp = await ensureClient(
  {
    name: 'Forgeline',
    isConfidential: true,
    grantTypes: ['urn:ietf:params:oauth:grant-type:device_code', 'refresh_token'],
    scopes: ['openid', 'profile', 'email', 'builds:run', 'artifacts:publish', 'deployments:write'],
    accessTokenFormat: 'jwt',
    tokenExchangeEnabled: true,
  },
  process.env.GATEWAY_CLIENT_ID && process.env.GATEWAY_CLIENT_SECRET,
);

const cleanupApp = await ensureClient(
  {
    name: 'Forgeline Nightly Cleanup',
    isConfidential: true,
    grantTypes: ['client_credentials'],
    scopes: ['builds:prune'],
    accessTokenFormat: 'jwt',
    tokenExchangeEnabled: false,
  },
  process.env.CLEANUP_CLIENT_ID && process.env.CLEANUP_CLIENT_SECRET,
);

// ---------------------------------------------------------------------------
// 3. Permissions and roles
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
// 4. The developer
// ---------------------------------------------------------------------------
const developerEmail = (process.env.DEVELOPER_EMAIL || 'dev@northwind-labs.example.com').trim().toLowerCase();
const savedPassword = process.env.DEVELOPER_PASSWORD;
const password = savedPassword || `Forge-${crypto.randomBytes(12).toString('base64url')}-7`;

const users = await list(`/admin/users?search=${encodeURIComponent(developerEmail)}`);
let developer = users.find((u) => (u.email || '').toLowerCase() === developerEmail);
const isNew = !developer;
if (isNew) {
  const answer = await call('POST', '/admin/users', {
    email: developerEmail,
    name: 'Dana Whitfield',
    password,
    emailVerified: true,
  });
  developer = answer.data ?? answer;
} else if (!savedPassword) {
  await call('PUT', `/admin/users/${developer.id}/password`, { password });
}
const held = (await call('GET', `/admin/users/${developer.id}/roles`)).data ?? [];
if (!held.some((r) => r.slug === 'deploy-staging')) {
  await call('POST', `/admin/users/${developer.id}/roles`, { roleSlug: 'deploy-staging' });
}
tracer.record({
  title: `${isNew ? 'Created' : 'Kept'} developer ${developerEmail} with the role deploy-staging`,
  method: isNew ? 'POST' : 'GET',
  url: `${api}/admin/users`,
  status: isNew ? 201 : 200,
  note: 'The account does not hold deploy-production, so `forge deploy production` is refused.',
  docsHref: 'https://docs.lumoauth.dev/api-reference/users',
});

tracer.summary();

// ---------------------------------------------------------------------------
// 5. Values for .env
// ---------------------------------------------------------------------------
printEnv({
  GATEWAY_CLIENT_ID: gatewayApp.client.clientId,
  ...(gatewayApp.secret ? { GATEWAY_CLIENT_SECRET: gatewayApp.secret } : {}),
  CLEANUP_CLIENT_ID: cleanupApp.client.clientId,
  ...(cleanupApp.secret ? { CLEANUP_CLIENT_SECRET: cleanupApp.secret } : {}),
  ...(savedPassword ? {} : { DEVELOPER_PASSWORD: password }),
});
console.log(`\nSign in as ${developerEmail} with DEVELOPER_PASSWORD.`);
