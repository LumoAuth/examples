#!/usr/bin/env node
/**
 * Idempotent seed script for Papertrail (Northwind Labs).
 *
 * Configures everything in LumoAuth that exposes an Admin API endpoint:
 *   1. Turns on passkey sign-in (`PATCH /admin/settings/authentication`)
 *      and magic-link sign-in (`PATCH /admin/settings/branding`).
 *   2. Creates or updates the public SPA OAuth client "Papertrail Web"
 *      with PKCE, JWT access tokens, localhost redirect URI, and CORS origin.
 *   3. Creates the permissions `papertrail.documents.comment` and
 *      `papertrail.folders.create`, the `design-reviewer` role (comment) for the
 *      `design-team` group, and the `papertrail-author` role (both) for Maya.
 *   4. Creates three verified fictional users:
 *        - Author:   Maya Chen    (maya.chen@northwind-labs.example)
 *        - Teammate: Liam Patel   (liam.patel@northwind-labs.example) -> member of `design-team`
 *        - Guest:    Samira Reyes (samira.reyes@partner-studio.example)
 *   5. Writes `seed/zanzibar-blueprint.json` with the exact `group`, `folder`,
 *      and `document` Zanzibar namespace schemas and initial relation tuples
 *      using the real LumoAuth user IDs, checks each one with
 *      `POST /api/v1/authz/zanzibar/check`, and prints the portal steps for
 *      those that are missing.
 *
 * Running this script twice creates no duplicates.
 *
 * Usage:
 *   npm run seed
 *   npm run seed -- --new-passwords   Sets and prints new passwords for Maya and Liam
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ApiError, ROOT_DIR, createAdminClient, loadEnvFile, printEnvBlock } from './admin.mjs';

loadEnvFile();

const baseUrl = (process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
const orgId = process.env.LUMOAUTH_ORG_ID?.trim();
const apiKey = process.env.LUMOAUTH_API_KEY?.trim();
const webUrl = (process.env.WEB_URL || `http://localhost:${process.env.WEB_PORT || '5173'}`).replace(/\/+$/, '');
const apiUrl = (process.env.API_URL || `http://localhost:${process.env.API_PORT || '8000'}`).replace(/\/+$/, '');

const authorEmail = (process.env.AUTHOR_EMAIL || 'maya.chen@northwind-labs.example').trim().toLowerCase();
const teammateEmail = (process.env.TEAMMATE_EMAIL || 'liam.patel@northwind-labs.example').trim().toLowerCase();
const guestEmail = (process.env.GUEST_EMAIL || 'samira.reyes@partner-studio.example').trim().toLowerCase();
const designGroupSlug = (process.env.DESIGN_GROUP_SLUG || 'design-team').trim();

const newPasswords = process.argv.includes('--new-passwords');
const passwords = {};

const missing = [];
if (!orgId) missing.push('LUMOAUTH_ORG_ID');
if (!apiKey) missing.push('LUMOAUTH_API_KEY');

if (missing.length > 0) {
  console.error('Missing required settings in .env:\n' + missing.map((m) => `  - ${m}`).join('\n'));
  console.error(`\nCreate an organization API key at:`);
  console.error(`  ${baseUrl}/orgs/${orgId || '<org>'}/portal/settings/api-keys`);
  process.exit(1);
}

const client = createAdminClient({ baseUrl, orgId, apiKey });

/**
 * Validated Zanzibar namespace definitions for Papertrail.
 * Mirrors the schema rules enforced by LumoAuth's NamespaceSchemaValidator:
 *   - `group` defines `member`, so `group:design-team#member` is a valid userset subject.
 *   - `folder` passes `owner` -> `editor` -> `viewer`, and supports nested parent folders.
 *   - `document` inherits `editor` and `viewer` from its `parent` folder via `tuple_to_userset`.
 */
export const ZANZIBAR_NAMESPACES = {
  group: {
    relations: {
      member: { _this: { relation: 'member' } },
    },
  },
  folder: {
    relations: {
      parent: { _this: { relation: 'parent' } },
      owner: { _this: { relation: 'owner' } },
      editor: {
        union: [
          { computed_userset: { relation: 'owner' } },
          { _this: { relation: 'editor' } },
          {
            tuple_to_userset: {
              tupleset: { relation: 'parent' },
              computed_userset: { relation: 'editor' },
            },
          },
        ],
      },
      viewer: {
        union: [
          { computed_userset: { relation: 'editor' } },
          { _this: { relation: 'viewer' } },
          {
            tuple_to_userset: {
              tupleset: { relation: 'parent' },
              computed_userset: { relation: 'viewer' },
            },
          },
        ],
      },
    },
  },
  document: {
    relations: {
      parent: { _this: { relation: 'parent' } },
      owner: { _this: { relation: 'owner' } },
      editor: {
        union: [
          { computed_userset: { relation: 'owner' } },
          { _this: { relation: 'editor' } },
          {
            tuple_to_userset: {
              tupleset: { relation: 'parent' },
              computed_userset: { relation: 'editor' },
            },
          },
        ],
      },
      viewer: {
        union: [
          { computed_userset: { relation: 'editor' } },
          { _this: { relation: 'viewer' } },
          {
            tuple_to_userset: {
              tupleset: { relation: 'parent' },
              computed_userset: { relation: 'viewer' },
            },
          },
        ],
      },
    },
  },
};

function buildInitialTuples({ authorId, teammateId, guestId }) {
  return [
    {
      objectNamespace: 'group',
      objectId: designGroupSlug,
      relation: 'member',
      userNamespace: 'user',
      userId: teammateId,
      userRelation: '',
      note: 'Liam Patel is a member of design-team.',
    },
    {
      objectNamespace: 'folder',
      objectId: 'design-specs',
      relation: 'owner',
      userNamespace: 'user',
      userId: authorId,
      userRelation: '',
      note: 'Maya Chen owns the Design Specs folder.',
    },
    {
      objectNamespace: 'folder',
      objectId: 'design-specs',
      relation: 'viewer',
      userNamespace: 'group',
      userId: designGroupSlug,
      userRelation: 'member',
      note: 'Every member of design-team can view every document in Design Specs.',
    },
    {
      objectNamespace: 'folder',
      objectId: 'launch-docs',
      relation: 'owner',
      userNamespace: 'user',
      userId: authorId,
      userRelation: '',
      note: 'Maya Chen owns the private Q4 Launch folder.',
    },
    {
      objectNamespace: 'document',
      objectId: 'design-tokens',
      relation: 'owner',
      userNamespace: 'user',
      userId: authorId,
      userRelation: '',
      note: 'Maya Chen owns Design Tokens v3.',
    },
    {
      objectNamespace: 'document',
      objectId: 'design-tokens',
      relation: 'parent',
      userNamespace: 'folder',
      userId: 'design-specs',
      userRelation: '',
      note: 'Design Tokens v3 lives inside folder:design-specs (inherits folder viewers).',
    },
    {
      objectNamespace: 'document',
      objectId: 'brand-guidelines',
      relation: 'owner',
      userNamespace: 'user',
      userId: authorId,
      userRelation: '',
      note: 'Maya Chen owns Brand Guidelines.',
    },
    {
      objectNamespace: 'document',
      objectId: 'brand-guidelines',
      relation: 'parent',
      userNamespace: 'folder',
      userId: 'design-specs',
      userRelation: '',
      note: 'Brand Guidelines lives inside folder:design-specs.',
    },
    {
      objectNamespace: 'document',
      objectId: 'brand-guidelines',
      relation: 'viewer',
      userNamespace: 'user',
      userId: guestId,
      userRelation: '',
      note: 'Samira Reyes (external guest) can view only Brand Guidelines.',
    },
    {
      objectNamespace: 'document',
      objectId: 'q4-launch-plan',
      relation: 'owner',
      userNamespace: 'user',
      userId: authorId,
      userRelation: '',
      note: 'Maya Chen owns Q4 Launch Plan.',
    },
    {
      objectNamespace: 'document',
      objectId: 'q4-launch-plan',
      relation: 'parent',
      userNamespace: 'folder',
      userId: 'launch-docs',
      userRelation: '',
      note: 'Q4 Launch Plan lives inside the private Q4 Launch folder.',
    },
  ];
}

async function ensureAuthAndLoginSettings() {
  const authCurrent = (await client.call('GET', '/admin/settings/authentication'))?.data ?? {};
  if (authCurrent.passkey_enabled === true) {
    console.log('[ok] passkey sign-in is already enabled');
  } else {
    try {
      await client.call('PATCH', '/admin/settings/authentication', { passkey_enabled: true });
      console.log('[updated] enabled passkey sign-in (passkey_enabled=true)');
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) {
        console.warn('[warn] could not enable passkeys (403); grant admin:settings:write or enable in portal.');
      } else {
        throw err;
      }
    }
  }

  const brandingCurrent = (await client.call('GET', '/admin/settings/branding'))?.data ?? {};
  if (brandingCurrent.magic_link_enabled === true) {
    console.log('[ok] magic-link sign-in is already enabled');
  } else {
    try {
      await client.call('PATCH', '/admin/settings/branding', { magic_link_enabled: true });
      console.log('[updated] enabled magic-link sign-in (magic_link_enabled=true)');
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) {
        console.warn('[warn] could not enable magic links (403); enable at portal/settings/login-page.');
      } else {
        throw err;
      }
    }
  }
}

async function ensurePublicSpaClient() {
  const desired = {
    name: 'Papertrail Web',
    isConfidential: false,
    requiresPkce: true,
    accessTokenFormat: 'jwt',
    tokenEndpointAuthMethod: 'none',
    redirectUris: [`${webUrl}/auth/callback`],
    allowedOrigins: [webUrl],
    postLogoutRedirectUris: [`${webUrl}/`],
    grantTypes: ['authorization_code', 'refresh_token'],
    scopes: ['openid', 'profile', 'email'],
  };

  const { item, created } = await client.ensure(
    '/admin/clients',
    (c) => c.name === desired.name,
    desired,
  );

  if (created) {
    console.log(`[created] public OAuth client "${desired.name}" (${item.clientId})`);
    return item.clientId;
  }

  await client.call('PATCH', `/admin/clients/${item.clientId}`, {
    redirectUris: desired.redirectUris,
    allowedOrigins: desired.allowedOrigins,
    postLogoutRedirectUris: desired.postLogoutRedirectUris,
    grantTypes: desired.grantTypes,
    scopes: desired.scopes,
    accessTokenFormat: desired.accessTokenFormat,
  });
  console.log(`[ok] public OAuth client "${desired.name}" already exists (${item.clientId})`);
  return item.clientId;
}

async function ensureUser({ email, givenName, familyName, roleLabel, passwordKey }) {
  const fullName = `${givenName} ${familyName}`;
  const generated = `${crypto.randomBytes(18).toString('base64url')}#Aa1`;
  const password = (!newPasswords && passwordKey && process.env[passwordKey]) || generated;
  const { item: user, created } = await client.ensure(
    `/admin/users?search=${encodeURIComponent(email)}`,
    (u) => typeof u.email === 'string' && u.email.toLowerCase() === email,
    {
      email,
      name: fullName,
      givenName,
      familyName,
      password,
      emailVerified: true,
      isActive: true,
    },
  );

  if (created) {
    if (passwordKey) passwords[passwordKey] = password;
    console.log(`[created] ${roleLabel}: ${fullName} <${email}> (${user.id})`);
    return user;
  }

  if (!user.emailVerified) {
    await client.call('POST', `/admin/users/${user.id}/mark-verified`);
    console.log(`[updated] ${roleLabel}: marked ${email} verified (${user.id})`);
  } else {
    console.log(`[ok] ${roleLabel}: ${fullName} <${email}> (${user.id})`);
  }
  if (newPasswords && passwordKey) {
    await client.call('PUT', `/admin/users/${user.id}/password`, { password });
    passwords[passwordKey] = password;
    console.log(`[updated] ${roleLabel}: new password`);
  }
  return user;
}

async function ensurePermission(slug, name, description) {
  const { item, created } = await client.ensure('/admin/permissions', (p) => p.slug === slug, {
    name,
    slug,
    description,
  });
  console.log(`[${created ? 'created' : 'ok'}] permission ${item.slug}`);
}

async function ensureRole(slug, name, description, permissions) {
  const { item, created } = await client.ensure('/admin/roles', (r) => r.slug === slug, {
    name,
    slug,
    description,
  });
  await client.call('PUT', `/admin/roles/${item.id}/permissions`, { permissions });
  console.log(`[${created ? 'created' : 'ok'}] role ${item.slug} -> [${permissions.join(', ')}]`);
  return item;
}

async function ensureGroupAndRoles(authorId, teammateId) {
  await ensurePermission(
    'papertrail.documents.comment',
    'Comment on Papertrail documents',
    'Post review notes on shared documents, and see who can open them.',
  );
  await ensurePermission(
    'papertrail.folders.create',
    'Create Papertrail folders',
    'Create new folders in Papertrail.',
  );
  const role = await ensureRole(
    'design-reviewer',
    'Design reviewer',
    'Teammates who can comment on shared design specs.',
    ['papertrail.documents.comment'],
  );
  const authorRole = await ensureRole(
    'papertrail-author',
    'Papertrail author',
    'People who create folders and comment on documents.',
    ['papertrail.documents.comment', 'papertrail.folders.create'],
  );

  const authorRoles = (await client.call('GET', `/admin/users/${authorId}/roles`))?.data ?? [];
  if (authorRoles.some((r) => r.slug === authorRole.slug)) {
    console.log(`[ok] author already holds the role ${authorRole.slug}`);
  } else {
    await client.call('POST', `/admin/users/${authorId}/roles`, { roleSlug: authorRole.slug });
    console.log(`[added] author -> role ${authorRole.slug}`);
  }

  const { item: group, created: groupCreated } = await client.ensure(
    '/admin/groups',
    (g) => g.slug === designGroupSlug,
    {
      name: 'Design Team',
      slug: designGroupSlug,
      description: 'Northwind Labs product design group used by Papertrail folder shares.',
    },
  );
  await client.call('PUT', `/admin/groups/${designGroupSlug}/roles`, {
    roles: [role.slug],
  });
  console.log(`[${groupCreated ? 'created' : 'ok'}] group ${group.slug} -> role ${role.slug}`);

  const members = await client.list(`/admin/groups/${designGroupSlug}/members`);
  const alreadyMember = members.some((m) => (m.id ?? m.userId) === teammateId);
  if (alreadyMember) {
    console.log(`[ok] teammate (${teammateId}) is already a member of ${designGroupSlug}`);
  } else {
    await client.call('POST', `/admin/groups/${designGroupSlug}/members`, {
      userId: teammateId,
    });
    console.log(`[added] teammate (${teammateId}) -> group ${designGroupSlug}`);
  }
}

/** Asks LumoAuth for each initial relationship and returns the ones that are missing. */
async function findMissingTuples(tuples) {
  const missing = [];
  for (const tuple of tuples) {
    const answer = await client.callAuthz('POST', '/zanzibar/check', {
      object: `${tuple.objectNamespace}:${tuple.objectId}`,
      relation: tuple.relation,
      subject: subjectOf(tuple),
    });
    if (answer?.allowed !== true) missing.push(tuple);
  }
  return missing;
}

function subjectOf(tuple) {
  return `${tuple.userNamespace}:${tuple.userId}${tuple.userRelation ? `#${tuple.userRelation}` : ''}`;
}

async function main() {
  console.log(`Seeding Papertrail on ${baseUrl} (organization: ${orgId})\n`);

  await ensureAuthAndLoginSettings();
  const clientId = await ensurePublicSpaClient();

  const author = await ensureUser({
    email: authorEmail,
    givenName: 'Maya',
    familyName: 'Chen',
    roleLabel: 'Author',
    passwordKey: 'AUTHOR_PASSWORD',
  });
  const teammate = await ensureUser({
    email: teammateEmail,
    givenName: 'Liam',
    familyName: 'Patel',
    roleLabel: 'Teammate',
    passwordKey: 'TEAMMATE_PASSWORD',
  });
  const guest = await ensureUser({
    email: guestEmail,
    givenName: 'Samira',
    familyName: 'Reyes',
    roleLabel: 'Guest',
    // No password: Samira signs in with the link from her email.
  });

  await ensureGroupAndRoles(author.id, teammate.id);

  const initialTuples = buildInitialTuples({
    authorId: author.id,
    teammateId: teammate.id,
    guestId: guest.id,
  });

  const blueprintPath = path.join(ROOT_DIR, 'seed', 'zanzibar-blueprint.json');
  const blueprint = {
    organization: orgId,
    portal: {
      overview: `${client.portalUrl}/zanzibar/`,
      createNamespace: `${client.portalUrl}/zanzibar/namespaces/create`,
      tuples: `${client.portalUrl}/zanzibar/tuples`,
      createTuple: `${client.portalUrl}/zanzibar/tuples/create`,
      tester: `${client.portalUrl}/zanzibar/tester`,
    },
    namespaces: ZANZIBAR_NAMESPACES,
    tuples: initialTuples,
  };
  fs.writeFileSync(blueprintPath, JSON.stringify(blueprint, null, 2) + '\n', 'utf8');
  console.log(`\n[written] Zanzibar portal blueprint -> seed/zanzibar-blueprint.json`);

  const missingTuples = await findMissingTuples(initialTuples);
  console.log('\n--- Zanzibar namespaces and tuples ---');
  if (missingTuples.length === 0) {
    console.log(`[ok] LumoAuth knows all ${initialTuples.length} initial relationships.`);
  } else {
    console.log(`[action needed] ${missingTuples.length} of ${initialTuples.length} relationships are missing.`);
    console.log('                LumoAuth has no REST API for them, so add them in the portal:');
    if (missingTuples.length === initialTuples.length) {
      console.log('\n  1. Create three namespaces at:');
      console.log(`     ${blueprint.portal.createNamespace}`);
      console.log('     For each one, enter the name, open "Schema JSON", and paste the line:');
      for (const [name, schema] of Object.entries(ZANZIBAR_NAMESPACES)) {
        console.log(`\n     ${name}`);
        console.log(`     ${JSON.stringify(schema)}`);
      }
    } else {
      console.log('\n  1. The namespaces exist.');
    }
    console.log('\n  2. Add these tuples at:');
    console.log(`     ${blueprint.portal.createTuple}\n`);
    for (const t of missingTuples) {
      console.log(`     ${t.objectNamespace}:${t.objectId}#${t.relation}@${subjectOf(t)}`);
    }
    console.log('\n  3. Run `npm run seed` again. It checks every relationship.');
    console.log('     (Requires the Fine-grained authorization add-on: https://docs.lumoauth.dev/pricing-matrix)');
  }

  printEnvBlock({
    LUMOAUTH_URL: baseUrl,
    LUMOAUTH_ORG_ID: orgId,
    LUMOAUTH_CLIENT_ID: clientId,
    WEB_URL: webUrl,
    API_URL: apiUrl,
    API_AUDIENCE: apiUrl,
    AUTHOR_USER_ID: author.id,
    AUTHOR_EMAIL: authorEmail,
    TEAMMATE_USER_ID: teammate.id,
    TEAMMATE_EMAIL: teammateEmail,
    GUEST_USER_ID: guest.id,
    GUEST_EMAIL: guestEmail,
    DESIGN_GROUP_SLUG: designGroupSlug,
    ...passwords,
  });

  if (Object.keys(passwords).length === 0) {
    console.log('\nFor new passwords of Maya and Liam, run: npm run seed -- --new-passwords');
  }
}

main().catch((err) => {
  console.error('\nSeed failed:', err.message);
  const needed = err instanceof ApiError && err.status === 403 && err.body?.details?.required_scopes;
  if (needed) {
    console.error(`Create an API key that has the scope ${needed.join(', ')}:`);
    console.error(`  ${client.portalUrl}/settings/api-keys`);
  }
  process.exit(1);
});
