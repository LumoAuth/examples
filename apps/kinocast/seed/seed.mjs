#!/usr/bin/env node
/**
 * Seed script for Kinocast. Running it twice creates no duplicates.
 *
 *   1. The public application "Kinocast Living Room TV": device authorization grant,
 *      rotating refresh tokens, JWT access tokens, and the CORS origin of the TV app.
 *   2. The confidential application "Kinocast Household" for the phone page:
 *      authorization code with PKCE, and the back-channel logout address when
 *      `BACKCHANNEL_LOGOUT_URI` is set.
 *   3. Google as a social provider, when `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are set.
 *   4. Two verified fictional accounts, Maya Chen (household owner) and Noah Rivera
 *      (family member), with the password in `DEMO_USER_PASSWORD`.
 *   5. `seed/zanzibar-blueprint.json`, with the `household` and `profile` namespaces and
 *      the five tuples that you add in the portal.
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
const tvAppUrl = (process.env.TV_APP_URL || `http://localhost:${process.env.TV_APP_PORT || '5174'}`).replace(/\/+$/, '');
const apiUrl = (process.env.API_URL || `http://localhost:${process.env.API_PORT || '4100'}`).replace(/\/+$/, '');
const backchannelLogoutUri = process.env.BACKCHANNEL_LOGOUT_URI?.trim() || '';
const googleClientId = process.env.GOOGLE_CLIENT_ID?.trim() || '';
const googleClientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim() || '';
const demoPassword = process.env.DEMO_USER_PASSWORD?.trim() || '';
const householdId = (process.env.HOUSEHOLD_ID || 'northwind-home').trim();
const ownerEmail = (process.env.OWNER_EMAIL || 'maya.chen@example.com').trim().toLowerCase();
const memberEmail = (process.env.MEMBER_EMAIL || 'noah.rivera@example.com').trim().toLowerCase();

const missing = [];
if (!orgId) missing.push('LUMOAUTH_ORG_ID');
if (!apiKey) missing.push('LUMOAUTH_API_KEY');

if (missing.length > 0) {
  console.error('Missing required settings in .env:\n' + missing.map((m) => `  - ${m}`).join('\n'));
  console.error('\nCreate an organization API key at:');
  console.error(`  ${baseUrl}/orgs/${orgId || '<org>'}/portal/settings/api-keys`);
  process.exit(1);
}

const client = createAdminClient({ baseUrl, orgId, apiKey });

/**
 * Validated Zanzibar namespace definitions for Kinocast households and profiles.
 * Matches the schema rules enforced by LumoAuth's NamespaceSchemaValidator:
 *   - `household`: an `owner` is automatically a `member` via `computed_userset`.
 *   - `profile`: a `viewer` is either the profile's `owner`, a direct `viewer`,
 *     or any `member` of the profile's `household` via `tuple_to_userset`.
 */
export const ZANZIBAR_NAMESPACES = {
  household: {
    relations: {
      owner: { _this: { relation: 'owner' } },
      member: {
        union: [
          { computed_userset: { relation: 'owner' } },
          { _this: { relation: 'member' } },
        ],
      },
    },
  },
  profile: {
    relations: {
      household: { _this: { relation: 'household' } },
      owner: { _this: { relation: 'owner' } },
      viewer: {
        union: [
          { computed_userset: { relation: 'owner' } },
          { _this: { relation: 'viewer' } },
          {
            tuple_to_userset: {
              tupleset: { relation: 'household' },
              computed_userset: { relation: 'member' },
            },
          },
        ],
      },
    },
  },
};

function buildInitialTuples({ ownerId, memberId }) {
  return [
    {
      objectNamespace: 'household',
      objectId: householdId,
      relation: 'owner',
      userNamespace: 'user',
      userId: ownerId,
      userRelation: '',
      note: 'Maya Chen owns the Northwind household and inherits household member.',
    },
    {
      objectNamespace: 'household',
      objectId: householdId,
      relation: 'member',
      userNamespace: 'user',
      userId: memberId,
      userRelation: '',
      note: 'Noah Rivera is a family member of the Northwind household.',
    },
    {
      objectNamespace: 'profile',
      objectId: 'living-room',
      relation: 'household',
      userNamespace: 'household',
      userId: householdId,
      userRelation: '',
      note: 'Living Room is shared with every member of household:northwind-home.',
    },
    {
      objectNamespace: 'profile',
      objectId: 'kids-corner',
      relation: 'household',
      userNamespace: 'household',
      userId: householdId,
      userRelation: '',
      note: 'Kids Corner is shared with every member of household:northwind-home.',
    },
    {
      objectNamespace: 'profile',
      objectId: 'maya-personal',
      relation: 'owner',
      userNamespace: 'user',
      userId: ownerId,
      userRelation: '',
      note: "Maya's Cinema is private to Maya Chen (not linked to household members).",
    },
  ];
}

async function ensureTvClient() {
  const name = 'Kinocast Living Room TV';
  const settings = {
    grantTypes: ['urn:ietf:params:oauth:grant-type:device_code', 'refresh_token'],
    scopes: ['openid', 'profile', 'email'],
    allowedOrigins: [tvAppUrl],
    accessTokenFormat: 'jwt',
  };
  const { item, created } = await client.ensure('/admin/clients', (c) => c.name === name, {
    name,
    isConfidential: false,
    tokenEndpointAuthMethod: 'none',
    ...settings,
  });
  if (!created) await client.call('PATCH', `/admin/clients/${item.clientId}`, settings);

  console.log(`[${created ? 'created' : 'ok'}] public application "${name}" (${item.clientId})`);
  console.log(`     grants: ${settings.grantTypes.join(', ')}`);
  return item.clientId;
}

/** The phone page signs people in with the authorization code flow, so it can receive logout tokens. */
async function ensureHouseholdClient() {
  const name = 'Kinocast Household';
  const validLogoutUri =
    backchannelLogoutUri.startsWith('https://') && !backchannelLogoutUri.includes('#');
  const settings = {
    grantTypes: ['authorization_code', 'refresh_token'],
    scopes: ['openid', 'profile', 'email'],
    redirectUris: [`${apiUrl}/auth/callback`],
    postLogoutRedirectUris: [`${apiUrl}/household`],
    ...(validLogoutUri ? { backchannelLogoutUri } : {}),
  };
  const { item, created } = await client.ensure('/admin/clients', (c) => c.name === name, {
    name,
    isConfidential: true,
    requiresPkce: true,
    ...settings,
  });
  if (!created) await client.call('PATCH', `/admin/clients/${item.clientId}`, settings);

  console.log(`[${created ? 'created' : 'ok'}] application "${name}" (${item.clientId})`);
  if (validLogoutUri) {
    console.log(`     back-channel logout: ${backchannelLogoutUri}`);
  } else if (backchannelLogoutUri) {
    console.warn(
      `[warn] BACKCHANNEL_LOGOUT_URI must be an https:// address without a fragment (got "${backchannelLogoutUri}"). Skipped.`,
    );
  } else {
    console.log('     BACKCHANNEL_LOGOUT_URI is not set, so LumoAuth sends no logout tokens to the phone page.');
    console.log(`     To receive them, expose ${apiUrl} at a public https:// address, set`);
    console.log('     BACKCHANNEL_LOGOUT_URI=https://<address>/auth/backchannel-logout, and run the seed again.');
  }

  let secret = item.secret;
  if (!created && !process.env.HOUSEHOLD_CLIENT_SECRET?.trim()) {
    // LumoAuth shows a secret once, and .env does not have it: create a new one.
    const rotated = await client.call('POST', `/admin/clients/${item.id}/rotate-secret`);
    secret = (rotated?.data ?? rotated).secret;
    console.log('     HOUSEHOLD_CLIENT_SECRET is not in .env, so the application has a new secret.');
  }
  return { clientId: item.clientId, clientSecret: secret };
}

async function ensureSocialProvider() {
  if (googleClientId && googleClientSecret) {
    const { item: provider, created } = await client.ensure(
      '/admin/social-providers',
      (p) => p.provider === 'google',
      {
        provider: 'google',
        displayName: 'Google',
        clientId: googleClientId,
        clientSecret: googleClientSecret,
        enabled: true,
        enableForOAuthApps: true,
      },
    );

    if (!provider.enabled) {
      await client.call('POST', `/admin/social-providers/${provider.id}/enable`);
    }
    const detail = (await client.call('GET', `/admin/social-providers/${provider.id}`))?.data ?? provider;
    console.log(
      `[${created ? 'created' : 'ok'}] Google social provider enabled (offered to OAuth apps: ${
        detail.enableForOAuthApps ? 'yes' : 'no'
      })`,
    );
    if (detail.callbackUrl) {
      console.log(`     Add this redirect URI to your Google OAuth client: ${detail.callbackUrl}`);
    }
    return;
  }

  try {
    const providers = await client.list('/admin/social-providers');
    const google = providers.find((p) => p.provider === 'google');
    if (google?.enabled) {
      console.log('[ok] Google social provider is already enabled in this organization');
    } else {
      console.log('[info] Google social login is not configured yet.');
      console.log('       Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env and re-run `npm run seed`,');
      console.log(`       or add a social provider in the portal: ${client.portalUrl}/social-login`);
    }
  } catch (err) {
    if (err instanceof ApiError && err.status === 403) {
      console.log('[info] Skipped social provider check (API key lacks admin:social:read).');
      console.log(`       Configure Google social login at: ${client.portalUrl}/social-login`);
    } else {
      throw err;
    }
  }
}

async function ensureUser({ email, givenName, familyName, roleLabel, password }) {
  const fullName = `${givenName} ${familyName}`;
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
    console.log(`[created] ${roleLabel}: ${fullName} <${email}> (${user.id})`);
    return user;
  }
  if (!user.emailVerified) {
    await client.call('POST', `/admin/users/${user.id}/mark-verified`);
  }
  if (!demoPassword) {
    // The password of an earlier run is not in .env, and LumoAuth never shows one.
    await client.call('PUT', `/admin/users/${user.id}/password`, { password });
    console.log(`[updated] ${roleLabel}: ${fullName} <${email}> has a new password (${user.id})`);
    return user;
  }
  console.log(`[ok] ${roleLabel}: ${fullName} <${email}> (${user.id})`);
  return user;
}

async function probeZanzibarLive(ownerId, memberId) {
  try {
    const ownerCheck = await client.callAuthz('POST', '/zanzibar/check', {
      object: `household:${householdId}`,
      relation: 'owner',
      subject: `user:${ownerId}`,
    });
    const sharedProfileCheck = await client.callAuthz('POST', '/zanzibar/check', {
      object: 'profile:living-room',
      relation: 'viewer',
      subject: `user:${memberId}`,
    });
    const privateDeniedCheck = await client.callAuthz('POST', '/zanzibar/check', {
      object: 'profile:maya-personal',
      relation: 'viewer',
      subject: `user:${memberId}`,
    });
    return {
      reachable: true,
      ownerAllowed: Boolean(ownerCheck?.allowed),
      sharedAllowed: Boolean(sharedProfileCheck?.allowed),
      privateDenied: privateDeniedCheck?.allowed === false,
    };
  } catch (err) {
    return {
      reachable: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function main() {
  console.log(`Seeding Kinocast on ${baseUrl} (organization: ${orgId})\n`);

  const clientId = await ensureTvClient();
  const householdClient = await ensureHouseholdClient();
  await ensureSocialProvider();
  const password = demoPassword || `Kinocast-${crypto.randomBytes(9).toString('base64url')}-7a`;

  const owner = await ensureUser({
    email: ownerEmail,
    givenName: 'Maya',
    familyName: 'Chen',
    roleLabel: 'Household owner',
    password,
  });
  const member = await ensureUser({
    email: memberEmail,
    givenName: 'Noah',
    familyName: 'Rivera',
    roleLabel: 'Family member',
    password,
  });

  const initialTuples = buildInitialTuples({
    ownerId: owner.id,
    memberId: member.id,
  });

  const blueprintPath = path.join(ROOT_DIR, 'seed', 'zanzibar-blueprint.json');
  const blueprint = {
    organization: orgId,
    householdId,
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
  console.log('\n[written] Zanzibar portal blueprint -> seed/zanzibar-blueprint.json');

  const probe = await probeZanzibarLive(owner.id, member.id);
  console.log('\n--- Zanzibar household & profile status ---');
  if (probe.reachable && probe.ownerAllowed && probe.sharedAllowed && probe.privateDenied) {
    console.log('[ok] The namespaces and tuples are in place: checks pass for the owner, the shared profiles, and the private profile.');
  } else {
    if (!probe.reachable) {
      console.log(`[info] Could not probe /api/v1/authz/zanzibar/check (${probe.error}).`);
      console.log('       The API key needs the `authz:check` scope, and the administrator who created it needs `policies.view`.');
    } else {
      console.log('[action needed] LumoAuth authors Zanzibar namespaces and tuples in the portal.');
      console.log('                Add the two namespaces and five tuples once:');
    }
    console.log('\n  1. Create two namespaces. For each one, enter the name, open "Schema JSON",');
    console.log('     and replace the text there with the schema:');
    console.log(`     ${blueprint.portal.createNamespace}\n`);
    for (const [name, schema] of Object.entries(ZANZIBAR_NAMESPACES)) {
      console.log(`     ${name}`);
      console.log(`     ${JSON.stringify(schema)}\n`);
    }
    console.log(`  2. Add these ${initialTuples.length} tuples (object, relation, subject):`);
    console.log(`     ${blueprint.portal.createTuple}\n`);
    for (const t of initialTuples) {
      const subject = t.userRelation
        ? `${t.userNamespace}:${t.userId}#${t.userRelation}`
        : `${t.userNamespace}:${t.userId}`;
      console.log(`     ${t.objectNamespace}:${t.objectId}#${t.relation}@${subject}`);
    }
    console.log('\n  3. Try a check in the Tester, or run `npm run seed` again:');
    console.log(`     ${blueprint.portal.tester}`);
    console.log('     (Check that your plan includes fine-grained authorization: https://docs.lumoauth.dev/pricing-matrix)');
  }

  printEnvBlock({
    LUMOAUTH_URL: baseUrl,
    LUMOAUTH_ORG_ID: orgId,
    LUMOAUTH_CLIENT_ID: clientId,
    HOUSEHOLD_CLIENT_ID: householdClient.clientId,
    HOUSEHOLD_CLIENT_SECRET: householdClient.clientSecret,
    SESSION_SECRET: process.env.SESSION_SECRET?.trim() || crypto.randomBytes(32).toString('hex'),
    TV_APP_URL: tvAppUrl,
    API_URL: apiUrl,
    HOUSEHOLD_ID: householdId,
    OWNER_EMAIL: ownerEmail,
    OWNER_USER_ID: owner.id,
    MEMBER_EMAIL: memberEmail,
    MEMBER_USER_ID: member.id,
    DEMO_USER_PASSWORD: password,
  });
  console.log(`\nSign in as ${ownerEmail} (owner) or ${memberEmail} (family member) with DEMO_USER_PASSWORD.`);
}

main().catch((err) => {
  console.error('\nSeed failed:', err.message);
  process.exit(1);
});
