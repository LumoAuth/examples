#!/usr/bin/env node
/**
 * Acme SCIM 2.0 identity provider pusher for Coretable.
 *
 * Plays Acme's enterprise identity provider pushing lifecycle changes to
 * LumoAuth's inbound SCIM 2.0 endpoint:
 *   - Discovers SCIM capabilities via GET /scim2.0/ServiceProviderConfig
 *   - Searches and creates an Acme employee (default: jordan.lee@acme.test)
 *   - Maps an IdP group (default: "Editor") to the LumoAuth role of that name via /scim2.0/Groups
 *   - Adds the user to Acme's customer organization (when LUMOAUTH_API_KEY is set)
 *   - Deactivates the user (PATCH active: false), revoking sessions and tokens at once
 *
 * Usage:
 *   node mock-idp/scim-sync.mjs --provision     # Push user + group -> role
 *   node mock-idp/scim-sync.mjs --deactivate    # Offboard user (active=false)
 *   node mock-idp/scim-sync.mjs --reactivate    # Restore user (active=true)
 *   node mock-idp/scim-sync.mjs                 # Run full provision -> deactivate -> reactivate cycle
 *   node mock-idp/scim-sync.mjs --provision --email priya.nair@acme.test --name "Priya Nair"
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ApiError, createAdminClient, loadEnvFile } from '../seed/admin.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
loadEnvFile();

const idpConfig = JSON.parse(fs.readFileSync(path.join(__dirname, 'idp-config.json'), 'utf8'));

const DOCS = {
  scim: 'https://docs.lumoauth.dev/scim/',
  scimGuide: 'https://docs.lumoauth.dev/user-guide/integrations/scim',
  orgs: 'https://docs.lumoauth.dev/user-guide/user-management/organizations',
  sessions: 'https://docs.lumoauth.dev/user-guide/user-management/sessions',
};

function parseArgs(argv) {
  const flags = {
    provision: false,
    deactivate: false,
    reactivate: false,
    email: idpConfig.scim.defaultUser.userName,
    name: idpConfig.scim.defaultUser.displayName,
    group: idpConfig.scim.groupToRole.scimGroupDisplayName,
    customerSlug: idpConfig.scim.groupToRole.customerOrganizationSlug,
    customerRole: idpConfig.scim.groupToRole.customerOrganizationRole,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--provision') flags.provision = true;
    else if (arg === '--deactivate') flags.deactivate = true;
    else if (arg === '--reactivate') flags.reactivate = true;
    else if (arg === '--email' && argv[i + 1]) flags.email = argv[++i];
    else if (arg === '--name' && argv[i + 1]) flags.name = argv[++i];
    else if (arg === '--group' && argv[i + 1]) flags.group = argv[++i];
    else if (arg === '--org' && argv[i + 1]) flags.customerSlug = argv[++i];
    else if (arg === '--role' && argv[i + 1]) flags.customerRole = argv[++i];
  }
  return flags;
}

/** Structured "How this works" CLI step logger (never prints raw tokens or secrets). */
function trace({ step, title, method, url, status, detail, docs }) {
  console.log(`\n[Step ${step}] ${title}`);
  if (method && url) {
    console.log(`  Request: ${method} ${url}${status !== undefined ? ` -> HTTP ${status}` : ''}`);
  }
  if (detail) console.log(`  Detail:  ${detail}`);
  if (docs) console.log(`  Docs:    ${docs}`);
}

const baseUrl = (process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
const orgId = process.env.LUMOAUTH_ORG_ID?.trim();
const scimToken = process.env.SCIM_TOKEN?.trim();
const apiKey = process.env.LUMOAUTH_API_KEY?.trim();

if (!orgId || !scimToken) {
  console.error('Missing LUMOAUTH_ORG_ID or SCIM_TOKEN in .env.');
  console.error('Run `npm run seed` first and copy the printed SCIM_TOKEN into .env.');
  process.exit(1);
}

const scimBase = `${baseUrl}/orgs/${encodeURIComponent(orgId)}/api/v1/scim2.0`;

async function scimRequest(method, reqPath, body, { auth = true } = {}) {
  const url = `${scimBase}${reqPath}`;
  const headers = {
    Accept: 'application/scim+json',
    ...(auth ? { Authorization: `Bearer ${scimToken}` } : {}),
    ...(body !== undefined ? { 'Content-Type': 'application/scim+json' } : {}),
  };
  const response = await fetch(url, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let parsed = text;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    // Keep raw text on parse error.
  }
  if (!response.ok) {
    throw new Error(`SCIM ${method} ${reqPath} answered HTTP ${response.status}: ${typeof parsed === 'string' ? parsed : JSON.stringify(parsed)}`);
  }
  return { status: response.status, url, data: parsed };
}

async function findScimUser(email) {
  const filter = encodeURIComponent(`userName eq "${email}"`);
  const res = await scimRequest('GET', `/Users?filter=${filter}`);
  return { ...res, user: res.data?.Resources?.[0] ?? null };
}

async function provisionUser(flags) {
  const [givenName, ...rest] = flags.name.trim().split(/\s+/);
  const familyName = rest.join(' ') || 'Member';

  // 1. Discover SCIM capabilities (unauthenticated discovery document).
  const spc = await scimRequest('GET', '/ServiceProviderConfig', undefined, { auth: false });
  trace({
    step: '1',
    title: 'Discovered LumoAuth SCIM 2.0 capabilities',
    method: 'GET',
    url: spc.url,
    status: spc.status,
    detail: `patch=${Boolean(spc.data?.patch?.supported)}, filter=${Boolean(spc.data?.filter?.supported)}, bulkMax=${spc.data?.bulk?.maxOperations ?? 0}`,
    docs: DOCS.scim,
  });

  // 2. Search before creating so re-running is idempotent.
  const search = await findScimUser(flags.email);
  let user = search.user;
  if (!user) {
    const created = await scimRequest('POST', '/Users', {
      schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'],
      userName: flags.email,
      externalId: `acme-${flags.email.split('@')[0]}`,
      name: { givenName, familyName },
      displayName: flags.name,
      emails: [{ value: flags.email, primary: true }],
      active: true,
    });
    user = created.data;
    trace({
      step: '2',
      title: `Created Acme user ${flags.email} via SCIM`,
      method: 'POST',
      url: created.url,
      status: created.status,
      detail: `scimUserId=${user.id}, active=${user.active}`,
      docs: DOCS.scimGuide,
    });
  } else {
    trace({
      step: '2',
      title: `Found existing Acme user ${flags.email} via SCIM filter`,
      method: 'GET',
      url: search.url,
      status: search.status,
      detail: `scimUserId=${user.id}, active=${user.active}`,
      docs: DOCS.scimGuide,
    });
  }

  // 3. Map IdP group -> LumoAuth organization role via /scim2.0/Groups. A SCIM group
  //    is a role of the organization, found by the exact name of the role.
  const groupFilter = encodeURIComponent(`displayName eq "${flags.group}"`);
  const groupSearch = await scimRequest('GET', `/Groups?filter=${groupFilter}`);
  let group = groupSearch.data?.Resources?.[0] ?? null;

  if (!group) {
    const createdGroup = await scimRequest('POST', '/Groups', {
      schemas: ['urn:ietf:params:scim:schemas:core:2.0:Group'],
      displayName: flags.group,
    });
    group = createdGroup.data;
  }

  const patchGroup = await scimRequest('PATCH', `/Groups/${encodeURIComponent(group.id)}`, {
    schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'],
    Operations: [
      {
        op: 'add',
        path: 'members',
        value: [{ value: user.id }],
      },
    ],
  });

  const userAfterGroup = await scimRequest('GET', `/Users/${encodeURIComponent(user.id)}`);
  const roleValues = (userAfterGroup.data?.roles ?? []).map((r) => r.value);
  trace({
    step: '3',
    title: `Mapped SCIM group "${group.displayName}" to a LumoAuth role`,
    method: 'PATCH',
    url: patchGroup.url,
    status: patchGroup.status,
    detail: `groupId=${group.id}, userRoles=[${roleValues.join(', ')}]`,
    docs: DOCS.scimGuide,
  });

  // 4. Add the provisioned user into Acme's customer organization with their customer role.
  if (apiKey) {
    const admin = createAdminClient({ baseUrl, orgId, apiKey });
    const orgRoles = await admin.list(`/admin/organizations/${encodeURIComponent(flags.customerSlug)}/roles`);
    const role = orgRoles.find((r) => r.slug === flags.customerRole) ?? orgRoles.find((r) => r.slug === 'member');
    const members = await admin.list(`/admin/organizations/${encodeURIComponent(flags.customerSlug)}/members`);
    const existingMember = members.find(
      (m) => m.user?.id === user.id || m.user?.email?.toLowerCase() === flags.email.toLowerCase(),
    );
    if (!existingMember) {
      try {
        await admin.call('POST', `/admin/organizations/${encodeURIComponent(flags.customerSlug)}/members`, {
          userId: user.id,
          roleId: role?.id,
        });
      } catch (err) {
        if (!(err instanceof ApiError && err.status === 409)) throw err;
      }
    }
    trace({
      step: '4',
      title: `Assigned ${flags.email} to customer organization "${flags.customerSlug}"`,
      method: 'POST',
      url: `${admin.api}/admin/organizations/${flags.customerSlug}/members`,
      status: existingMember ? 200 : 201,
      detail: `customerOrg=${flags.customerSlug}, org_role=${role?.slug ?? flags.customerRole} (SCIM provisions at the top-level organization; membership links the user to Acme).`,
      docs: DOCS.orgs,
    });
  }

  return user;
}

async function setUserActive(flags, active) {
  const search = await findScimUser(flags.email);
  if (!search.user) {
    throw new Error(`No SCIM user found for ${flags.email}. Run --provision first.`);
  }
  const patched = await scimRequest('PATCH', `/Users/${encodeURIComponent(search.user.id)}`, {
    schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'],
    Operations: [{ op: 'replace', path: 'active', value: active }],
  });
  trace({
    step: active ? '6' : '5',
    title: active
      ? `Reactivated ${flags.email} via SCIM (active=true)`
      : `Deactivated ${flags.email} via SCIM (active=false — session ended at once)`,
    method: 'PATCH',
    url: patched.url,
    status: patched.status,
    detail: active
      ? `active=${patched.data?.active}. LumoAuth lifted the SCIM block because SCIM set it.`
      : `active=${patched.data?.active}. LumoAuth blocked sign-in and revoked all active sessions and tokens for this user.`,
    docs: DOCS.sessions,
  });
}

async function main() {
  const flags = parseArgs(process.argv.slice(2));
  const explicitMode = flags.provision || flags.deactivate || flags.reactivate;

  console.log(`Acme SCIM 2.0 Pusher -> ${scimBase}`);

  if (!explicitMode) {
    // Full lifecycle walkthrough: provision -> deactivate -> reactivate.
    await provisionUser(flags);
    await setUserActive(flags, false);
    await setUserActive(flags, true);
    console.log('\nSCIM lifecycle walkthrough complete.');
    return;
  }

  if (flags.provision) await provisionUser(flags);
  if (flags.deactivate) await setUserActive(flags, false);
  if (flags.reactivate) await setUserActive(flags, true);
}

main().catch((err) => {
  console.error('\nSCIM sync failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
