#!/usr/bin/env node
// Compares the scopes, permissions and roles of an organization with the list
// in this file, with the generated client @lumoauth/api-client (lumo.api).
//
//   node deploy-service/src/ci-sync.mjs            Apply the differences
//   node deploy-service/src/ci-sync.mjs --check    Only report them: exit code 2
//                                                  when something differs, 0 when not
//
// API key scopes: admin:permissions:read, admin:roles:read, admin:clients:read,
// admin:settings:read. To apply, also admin:permissions:write and admin:roles:write.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LumoAuthBackend } from '@lumoauth/backend';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(__dirname, '..', '..');

function loadDotEnv() {
  const envFile = path.join(APP_ROOT, '.env');
  if (!fs.existsSync(envFile)) return;
  const raw = fs.readFileSync(envFile, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = value;
  }
}

loadDotEnv();

const checkOnly = process.argv.includes('--check') || process.env.DRY_RUN === '1';
const baseUrl = (process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
const orgId = (process.env.LUMOAUTH_ORG_ID || '').trim();
const apiKey = (process.env.LUMOAUTH_API_KEY || '').trim();

if (!orgId || !apiKey) {
  console.error('Missing LUMOAUTH_ORG_ID or LUMOAUTH_API_KEY.');
  console.error(`Create a scoped CI API key at: ${baseUrl}/orgs/${orgId || '<org>'}/portal/settings/api-keys`);
  process.exit(1);
}

// What the organization must have.
const DESIRED_SCOPES = [
  { name: 'builds:run', description: 'Run a build in build-service.' },
  { name: 'builds:prune', description: 'Prune old builds in build-service.' },
  { name: 'artifacts:publish', description: 'Publish an image in artifact-service.' },
  { name: 'deployments:write', description: 'Deploy an image in deploy-service.' },
];

const DESIRED_PERMISSIONS = [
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

const DESIRED_ROLES = [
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

const lumo = new LumoAuthBackend({
  baseUrl,
  orgId,
  secretKey: apiKey,
});

// Construct generated API clients from @lumoauth/api-client pre-configured with
// this backend's base URL and X-API-Key header.
const { AdminPermissionsApi, AdminRolesApi, AdminOAuthClientsApi, AdminSandboxApi } = lumo.api.module;
const permissionsApi = lumo.api.create(AdminPermissionsApi);
const rolesApi = lumo.api.create(AdminRolesApi);
const clientsApi = lumo.api.create(AdminOAuthClientsApi);
const sandboxApi = lumo.api.create(AdminSandboxApi);

async function withRateLimitRetry(label, fn, maxAttempts = 5) {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (error) {
      const status = error?.response?.status;
      if (status !== 429 || attempt === maxAttempts) throw error;
      const retryHeader = error.response?.headers?.['retry-after'];
      const waitSec = retryHeader && Number.isFinite(Number(retryHeader)) ? Number(retryHeader) : 2 ** (attempt - 1);
      const jitterMs = Math.floor(Math.random() * 400);
      console.log(`[429] ${label}: waiting ${waitSec}s before retry ${attempt + 1}/${maxAttempts}`);
      await new Promise((resolve) => setTimeout(resolve, waitSec * 1000 + jitterMs));
    }
  }
}

/** Reads every page of a list. The generated methods take the page as a request option. */
async function listAll(label, fn) {
  const items = [];
  for (let page = 1; ; page++) {
    const { data } = await withRateLimitRetry(label, () => fn({ params: { page, limit: 100 } }));
    items.push(...(data?.data ?? []));
    if (!data?.pagination?.hasNextPage) return items;
  }
}

let drift = 0;
let stepIndex = 0;

function logStep(title, method, endpoint, status, note, docsHref) {
  stepIndex++;
  console.log(`\n[${stepIndex}] ${title}`);
  console.log(`    ${method} ${baseUrl}/orgs/${orgId}/api/v1${endpoint} -> ${status}`);
  if (note) console.log(`    ${note}`);
  if (docsHref) console.log(`    Docs: ${docsHref}`);
}

// 1. Scopes
const scopes = await listAll('list scopes', (page) => permissionsApi.adminScopesList({ orgId }, page));
const existingScopes = new Set(scopes.map((s) => s.name));
for (const scope of DESIRED_SCOPES) {
  if (existingScopes.has(scope.name)) {
    logStep(`Scope ${scope.name}: unchanged`, 'GET', '/admin/scopes', 200, scope.description, 'https://docs.lumoauth.dev/oauth/scopes');
    continue;
  }
  drift++;
  if (checkOnly) {
    logStep(`Scope ${scope.name}: would be created`, 'POST', '/admin/scopes', 'not sent', 'Run without --check to apply.', 'https://docs.lumoauth.dev/oauth/scopes');
  } else {
    await withRateLimitRetry(`create scope ${scope.name}`, () =>
      permissionsApi.adminScopesCreate({ orgId, adminScopesCreateRequest: scope }),
    );
    logStep(`Scope ${scope.name}: created`, 'POST', '/admin/scopes', 201, scope.description, 'https://docs.lumoauth.dev/oauth/scopes');
  }
}

// 2. Permissions
const permissions = await listAll('list permissions', (page) => permissionsApi.adminPermissionsList({ orgId }, page));
const existingPerms = new Set(permissions.map((p) => p.slug));
for (const perm of DESIRED_PERMISSIONS) {
  if (existingPerms.has(perm.slug)) {
    logStep(`Permission ${perm.slug}: unchanged`, 'GET', '/admin/permissions', 200, perm.description, 'https://docs.lumoauth.dev/api-reference/permissions');
    continue;
  }
  drift++;
  if (checkOnly) {
    logStep(`Permission ${perm.slug}: would be created`, 'POST', '/admin/permissions', 'not sent', 'Run without --check to apply.', 'https://docs.lumoauth.dev/api-reference/permissions');
  } else {
    await withRateLimitRetry(`create permission ${perm.slug}`, () =>
      permissionsApi.adminPermissionsCreate({ orgId, adminPermissionsCreateRequest: perm }),
    );
    logStep(`Permission ${perm.slug}: created`, 'POST', '/admin/permissions', 201, perm.description, 'https://docs.lumoauth.dev/api-reference/permissions');
  }
}

// 3. Roles and their permissions
const roles = await listAll('list roles', (page) => rolesApi.adminRolesList({ orgId }, page));
const rolesBySlug = new Map(roles.map((r) => [r.slug, r]));
for (const spec of DESIRED_ROLES) {
  let role = rolesBySlug.get(spec.slug);
  if (!role) {
    drift++;
    if (checkOnly) {
      logStep(`Role ${spec.slug}: would be created`, 'POST', '/admin/roles', 'not sent', `Permissions: ${spec.permissions.join(', ')}`, 'https://docs.lumoauth.dev/api-reference/roles');
      continue;
    }
    const { data: created } = await withRateLimitRetry(`create role ${spec.slug}`, () =>
      rolesApi.adminRolesCreate({
        orgId,
        adminRolesCreateRequest: {
          name: spec.name,
          slug: spec.slug,
          description: spec.description,
          permissions: spec.permissions,
        },
      }),
    );
    role = created?.data ?? created;
    logStep(`Role ${spec.slug}: created`, 'POST', '/admin/roles', 201, `Permissions: ${spec.permissions.join(', ')}`, 'https://docs.lumoauth.dev/api-reference/roles');
    continue;
  }

  // The list of roles has no permissions, so read the role itself.
  const { data: detail } = await withRateLimitRetry(`read role ${spec.slug}`, () =>
    rolesApi.adminRolesGet({ orgId, roleId: role.id }),
  );
  const currentPerms = (detail?.data?.permissions ?? []).map((p) => p.slug).sort();
  const desiredPerms = [...spec.permissions].sort();
  if (JSON.stringify(currentPerms) === JSON.stringify(desiredPerms)) {
    logStep(`Role ${spec.slug}: unchanged`, 'GET', '/admin/roles', 200, `Permissions: ${desiredPerms.join(', ')}`, 'https://docs.lumoauth.dev/api-reference/roles');
  } else {
    drift++;
    if (checkOnly) {
      logStep(`Role ${spec.slug}: would update permissions`, 'PUT', `/admin/roles/${role.id}/permissions`, 'not sent', `Want: ${desiredPerms.join(', ')}`, 'https://docs.lumoauth.dev/api-reference/roles');
    } else {
      await withRateLimitRetry(`update role ${spec.slug}`, () =>
        rolesApi.adminRolesUpdatePermissions({
          orgId,
          roleId: role.id,
          adminRolesUpdatePermissionsRequest: { permissions: desiredPerms },
        }),
      );
      logStep(`Role ${spec.slug}: updated permissions`, 'PUT', `/admin/roles/${role.id}/permissions`, 200, `Permissions: ${desiredPerms.join(', ')}`, 'https://docs.lumoauth.dev/api-reference/roles');
    }
  }
}

// 4. Report the applications and the sandboxes. Nothing changes here.
const clients = await listAll('list clients', (page) => clientsApi.listClients({ orgId }, page));
const forgeClients = clients.filter((c) => String(c.name || '').startsWith('Forgeline'));
logStep(
  `Found ${forgeClients.length} Forgeline application(s)`,
  'GET',
  '/admin/clients',
  200,
  forgeClients.map((c) => `${c.name} (${c.clientId})`).join('; ') || 'None. Run npm run seed.',
  'https://docs.lumoauth.dev/oauth/clients',
);

try {
  const { data: sandboxAnswer } = await withRateLimitRetry('list sandboxes', () =>
    sandboxApi.adminSandboxList({ orgId }),
  );
  const sandboxes = sandboxAnswer?.data ?? [];
  logStep(
    `Found ${sandboxes.length} active sandbox(es)`,
    'GET',
    '/admin/sandbox',
    200,
    sandboxes.map((s) => s.slug || s.name).join(', ') || 'None.',
    'https://docs.lumoauth.dev/cli/dev',
  );
} catch (error) {
  if (error?.response?.status === 403) {
    logStep(
      'Sandbox listing skipped (API key lacks admin:settings:read)',
      'GET',
      '/admin/sandbox',
      403,
      'Grant admin:settings:read on your CI API key to inspect sandboxes.',
      'https://docs.lumoauth.dev/user-guide/applications/api-keys',
    );
  } else {
    throw error;
  }
}

console.log(`\n${drift} change(s) ${checkOnly ? 'needed' : 'applied'}.`);
if (checkOnly && drift > 0) {
  process.exit(2);
}
