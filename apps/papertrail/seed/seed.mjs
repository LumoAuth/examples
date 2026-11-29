#!/usr/bin/env node
/**
 * Idempotent seed script for Papertrail (Northwind Labs).
 *
 * Configures everything in LumoAuth that exposes an Admin API endpoint:
 *   1. Turns on passkey sign-in (`PATCH /admin/settings/authentication`)
 *      and magic-link sign-in (`PATCH /admin/settings/branding`).
 *   2. Creates or updates the public SPA OAuth client "Papertrail Web"
 *      with PKCE, JWT access tokens, localhost redirect URI, and CORS origin.
 *   3. Creates the `papertrail.documents.comment` permission, the
 *      `design-reviewer` role holding it, and the `design-team` group holding
 *      that role.
 *   4. Creates three verified fictional users:
 *        - Author:   Maya Chen    (maya.chen@northwind-labs.example)
 *        - Teammate: Liam Patel   (liam.patel@northwind-labs.example) -> member of `design-team`
 *        - Guest:    Samira Reyes (samira.reyes@partner-studio.example)
 *   5. Writes `seed/zanzibar-blueprint.json` with the exact `group`, `folder`,
 *      and `document` Zanzibar namespace schemas and initial relation tuples
 *      using the real LumoAuth user IDs, checks whether they are already
 *      active via `POST /api/v1/authz/zanzibar/check`, and prints the portal
 *      steps if any are not yet added.
 *
 * Running this script twice creates no duplicates.
 *
 * Usage:
 *   npm run seed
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

async function ensureUser({ email, givenName, familyName, roleLabel }) {
  const fullName = `${givenName} ${familyName}`;
  const generatedPassword = `${crypto.randomBytes(18).toString('base64url')}#Aa1`;
  const { item: user, created } = await client.ensure(
    `/admin/users?search=${encodeURIComponent(email)}`,
    (u) => typeof u.email === 'string' && u.email.toLowerCase() === email,
    {
      email,
      name: fullName,
      givenName,
      familyName,
      password: generatedPassword,
      emailVerified: true,
      isActive: true,
    },
  );

  if (created) {
    console.log(`[created] ${roleLabel}: ${fullName} <${email}> (${user.id})`);
    return user;
  }

  if (!user.emailVerified) {
    await client.call('POST', `/admin/users/${user.id}/mark-verified`);
    console.log(`[updated] ${roleLabel}: marked ${email} verified (${user.id})`);
  } else {
    console.log(`[ok] ${roleLabel}: ${fullName} <${email}> (${user.id})`);
  }
  return user;
}

async function ensureGroupAndRole(teammateId) {
  const { item: perm, created: permCreated } = await client.ensure(
    '/admin/permissions',
    (p) => p.slug === 'papertrail.documents.comment',
    {
      name: 'Comment on Papertrail documents',
      slug: 'papertrail.documents.comment',
      description: 'Post review notes on shared documents in Papertrail.',
    },
  );
  console.log(`[${permCreated ? 'created' : 'ok'}] permission ${perm.slug}`);

  const { item: role, created: roleCreated } = await client.ensure(
    '/admin/roles',
    (r) => r.slug === 'design-reviewer',
    {
      name: 'Design reviewer',
      slug: 'design-reviewer',
      description: 'Teammates who can comment on shared design specs.',
    },
  );
  await client.call('PUT', `/admin/roles/${role.id}/permissions`, {
    permissions: [perm.slug],
  });
  console.log(`[${roleCreated ? 'created' : 'ok'}] role ${role.slug} -> [${perm.slug}]`);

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

async function probeZanzibarLive(authorId, teammateId) {
  try {
    const ownerCheck = await client.callAuthz('POST', '/zanzibar/check', {
      object: 'document:design-tokens',
      relation: 'owner',
      subject: `user:${authorId}`,
    });
    const inheritedCheck = await client.callAuthz('POST', '/zanzibar/check', {
      object: 'document:design-tokens',
      relation: 'viewer',
      subject: `user:${teammateId}`,
    });
    return {
      reachable: true,
      ownerAllowed: Boolean(ownerCheck?.allowed),
      inheritedAllowed: Boolean(inheritedCheck?.allowed),
    };
  } catch (err) {
    return {
      reachable: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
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
  });
  const teammate = await ensureUser({
    email: teammateEmail,
    givenName: 'Liam',
    familyName: 'Patel',
    roleLabel: 'Teammate',
  });
  const guest = await ensureUser({
    email: guestEmail,
    givenName: 'Samira',
    familyName: 'Reyes',
    roleLabel: 'Guest',
  });

  await ensureGroupAndRole(teammate.id);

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

  const probe = await probeZanzibarLive(author.id, teammate.id);
  console.log('\n--- Zanzibar namespaces & tuples status ---');
  if (probe.reachable && probe.ownerAllowed && probe.inheritedAllowed) {
    console.log('[ok] LumoAuth Zanzibar checks already pass for both direct owner and inherited group viewer.');
  } else {
    if (!probe.reachable) {
      console.log(`[info] Could not probe /api/v1/authz/zanzibar/check (${probe.error}).`);
      console.log('       Make sure your API key holds the `authz:check` scope and your user holds `policies.view`.');
    } else {
      console.log('[action needed] LumoAuth does not expose a REST API for writing Zanzibar namespaces or tuples.');
      console.log('                Add the three namespaces and initial tuples once in the portal:');
    }
    console.log(`\n  1. Create namespaces ("group", "folder", "document") at:`);
    console.log(`     ${blueprint.portal.createNamespace}`);
    console.log(`     Schemas are saved in seed/zanzibar-blueprint.json.`);
    console.log(`\n  2. Add these ${initialTuples.length} tuples at:`);
    console.log(`     ${blueprint.portal.createTuple}\n`);
    for (const t of initialTuples) {
      const subject = t.userRelation
        ? `${t.userNamespace}:${t.userId}#${t.userRelation}`
        : `${t.userNamespace}:${t.userId}`;
      console.log(`     ${t.objectNamespace}:${t.objectId}#${t.relation}@${subject}`);
    }
    console.log(`\n  3. Verify inheritance in the portal Tester at:`);
    console.log(`     ${blueprint.portal.tester}`);
    console.log(`     (Requires the Fine-grained authorization add-on: https://docs.lumoauth.dev/pricing-matrix)`);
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
  });
}

main().catch((err) => {
  console.error('\nSeed failed:', err.message);
  process.exit(1);
});
