#!/usr/bin/env node
/**
 * Idempotent seed script for Deskmate across BOTH LumoAuth organizations:
 *
 *   Organization A (Identity Provider / chat org):
 *     1. Enables the Cross App Access IdP role (`xaa_idp_enabled: true`).
 *     2. Creates or updates the confidential client "Deskmate Assistant".
 *     3. Ensures the test employee exists with a verified email address.
 *
 *   Organization B (Wiki resource org):
 *     4. Enables the Cross App Access resource role (`xaa_resource_enabled: true`).
 *     5. Ensures the custom OAuth scope `wiki:read`.
 *     6. Creates or updates the confidential client "Northwind Wiki" (JWT access tokens).
 *     7. Ensures the same test employee exists with a verified email address.
 *
 * Usage:
 *   npm run seed
 *   npm run seed -- --rotate-secrets   # rotate client secrets and print fresh values
 */

import crypto from 'node:crypto';
import { ApiError, createAdminClient, loadEnvFile, printEnvBlock } from './admin.mjs';

loadEnvFile();

const rotateSecrets = process.argv.includes('--rotate-secrets');
const baseUrl = (process.env.LUMOAUTH_URL || process.env.NEXT_PUBLIC_LUMOAUTH_DOMAIN || 'https://app.lumoauth.dev').replace(/\/+$/, '');
const idpOrgId = process.env.NEXT_PUBLIC_LUMOAUTH_ORG_ID || process.env.LUMOAUTH_ORG_ID;
const idpApiKey = process.env.LUMOAUTH_IDP_API_KEY || process.env.LUMOAUTH_API_KEY;
const wikiOrgId = process.env.WIKI_ORG_ID;
const wikiApiKey = process.env.WIKI_API_KEY;
const assistantPort = Number(process.env.ASSISTANT_PORT || 3000);
const wikiPort = Number(process.env.WIKI_PORT || 8001);
const wikiResourceUri = (process.env.WIKI_RESOURCE_URI || `http://localhost:${wikiPort}`).replace(/\/+$/, '');
const testEmail = (process.env.TEST_USER_EMAIL || 'alex.morgan@northwind-labs.example').trim().toLowerCase();
// The employee signs in at Organization A only, so only that account gets a password.
const configuredPassword = process.env.TEST_USER_PASSWORD?.trim() || undefined;
const testPassword = configuredPassword || `Deskmate-${crypto.randomBytes(10).toString('base64url')}#9a`;

const missing = [];
if (!idpOrgId) missing.push('NEXT_PUBLIC_LUMOAUTH_ORG_ID (Organization A slug)');
if (!idpApiKey) missing.push('LUMOAUTH_IDP_API_KEY (Organization A Admin API key)');
if (!wikiOrgId) missing.push('WIKI_ORG_ID (Organization B slug)');
if (!wikiApiKey) missing.push('WIKI_API_KEY (Organization B Admin API key)');

if (missing.length > 0) {
  console.error('Missing required settings in .env:\n' + missing.map((m) => `  - ${m}`).join('\n'));
  console.error(`\nCreate API keys in each organization at:`);
  console.error(`  Org A: ${baseUrl}/orgs/${idpOrgId || '<org-a>'}/portal/settings/api-keys`);
  console.error(`  Org B: ${baseUrl}/orgs/${wikiOrgId || '<org-b>'}/portal/settings/api-keys`);
  process.exit(1);
}

if (idpOrgId === wikiOrgId) {
  console.error('NEXT_PUBLIC_LUMOAUTH_ORG_ID and WIKI_ORG_ID must name two different organizations.');
  process.exit(1);
}

const orgA = createAdminClient({ baseUrl, orgId: idpOrgId, apiKey: idpApiKey });
const orgB = createAdminClient({ baseUrl, orgId: wikiOrgId, apiKey: wikiApiKey });

const callbackUri = `http://localhost:${assistantPort}/api/auth/callback`;
const postLogoutUri = `http://localhost:${assistantPort}/`;

async function ensureAuthSettings(client, label, desired) {
  const current = (await client.call('GET', '/admin/settings/authentication'))?.data ?? {};
  const needsUpdate = Object.entries(desired).some(([k, v]) => current[k] !== v);
  if (!needsUpdate) {
    console.log(`[ok] ${label}: auth settings already match (${Object.keys(desired).join(', ')})`);
    return;
  }
  try {
    await client.call('PATCH', '/admin/settings/authentication', desired);
    console.log(`[updated] ${label}: enabled ${Object.keys(desired).join(', ')}`);
  } catch (err) {
    if (err instanceof ApiError && err.status === 403) {
      console.error(
        `[blocked] ${label}: could not switch on ${Object.keys(desired).join(', ')} (403). ` +
          'Check that your plan includes Cross App Access in https://docs.lumoauth.dev/pricing-matrix ' +
          'and that the API key holds admin:settings:write.',
      );
    }
    throw err;
  }
}

async function ensureClient(client, label, config) {
  const { item, created } = await client.ensure(
    '/admin/clients',
    (c) => c.name === config.name,
    config,
  );

  // Only a new secret is printed. One that is already in .env stays there.
  let secret = created ? item.secret : null;
  if (!created) {
    await client.call('PATCH', `/admin/clients/${item.clientId}`, {
      redirectUris: config.redirectUris,
      postLogoutRedirectUris: config.postLogoutRedirectUris,
      grantTypes: config.grantTypes,
      scopes: config.scopes,
      accessTokenFormat: config.accessTokenFormat,
      ...(config.tokenExchangeEnabled !== undefined ? { tokenExchangeEnabled: config.tokenExchangeEnabled } : {}),
    });
    if (rotateSecrets) {
      const rotated = await client.call('POST', `/admin/clients/${item.clientId}/rotate-secret`);
      secret = rotated?.data?.secret ?? rotated?.secret ?? secret;
      console.log(`[rotated] ${label}: rotated secret for "${config.name}" (${item.clientId})`);
    } else {
      console.log(`[ok] ${label}: client "${config.name}" already exists (${item.clientId})`);
    }
  } else {
    console.log(`[created] ${label}: client "${config.name}" (${item.clientId})`);
  }

  return { clientId: item.clientId, secret };
}

async function ensureVerifiedEmployee(client, label, password) {
  const { item: user, created } = await client.ensure(
    `/admin/users?search=${encodeURIComponent(testEmail)}`,
    (u) => typeof u.email === 'string' && u.email.toLowerCase() === testEmail,
    {
      email: testEmail,
      name: 'Alex Morgan',
      givenName: 'Alex',
      familyName: 'Morgan',
      emailVerified: true,
      isActive: true,
      ...(password ? { password } : {}),
    },
  );

  if (created) {
    console.log(`[created] ${label}: employee ${testEmail} (${user.id}, email verified)`);
    return { user, created };
  }

  if (!user.emailVerified) {
    await client.call('POST', `/admin/users/${user.id}/mark-verified`);
    console.log(`[updated] ${label}: marked ${testEmail} email as verified (${user.id})`);
  } else {
    console.log(`[ok] ${label}: employee ${testEmail} already verified (${user.id})`);
  }
  return { user, created };
}

async function main() {
  console.log(`Seeding Deskmate on ${baseUrl}`);
  console.log(`  Organization A (IdP):  ${orgA.orgId}`);
  console.log(`  Organization B (Wiki): ${orgB.orgId}\n`);

  // --- Organization A (Identity Provider / Chat tool) ---
  await ensureAuthSettings(orgA, `Org A (${orgA.orgId})`, {
    xaa_idp_enabled: true,
  });

  const assistantClient = await ensureClient(
    orgA,
    `Org A (${orgA.orgId})`,
    {
      name: 'Deskmate Assistant',
      isConfidential: true,
      requiresPkce: true,
      redirectUris: [callbackUri],
      postLogoutRedirectUris: [postLogoutUri],
      grantTypes: [
        'authorization_code',
        'refresh_token',
        'urn:ietf:params:oauth:grant-type:token-exchange',
      ],
      scopes: ['openid', 'profile', 'email'],
      accessTokenFormat: 'jwt',
      tokenExchangeEnabled: true,
    },
  );

  const employee = await ensureVerifiedEmployee(orgA, `Org A (${orgA.orgId})`, testPassword);

  // --- Organization B (Wiki Resource Authorization Server) ---
  await ensureAuthSettings(orgB, `Org B (${orgB.orgId})`, {
    xaa_resource_enabled: true,
    xaa_resource_require_scope: true,
  });

  const { created: scopeCreated } = await orgB.ensure(
    '/admin/scopes',
    (s) => s.name === 'wiki:read',
    {
      name: 'wiki:read',
      description: 'Read internal Northwind Labs wiki articles',
    },
  );
  console.log(
    scopeCreated
      ? `[created] Org B (${orgB.orgId}): custom scope "wiki:read"`
      : `[ok] Org B (${orgB.orgId}): custom scope "wiki:read" already exists`,
  );

  const wikiClient = await ensureClient(
    orgB,
    `Org B (${orgB.orgId})`,
    {
      name: 'Northwind Wiki',
      isConfidential: true,
      // This client only redeems assertions. Nobody signs in with it.
      grantTypes: ['urn:ietf:params:oauth:grant-type:jwt-bearer'],
      scopes: ['wiki:read'],
      accessTokenFormat: 'jwt',
    },
  );

  await ensureVerifiedEmployee(orgB, `Org B (${orgB.orgId})`);

  const cookieSecret =
    (process.env.LUMOAUTH_SECRET ?? '').length >= 32 ? undefined : crypto.randomBytes(32).toString('hex');

  const wikiIssuer = (process.env.WIKI_ISSUER || orgB.issuer).replace(/\/+$/, '');

  printEnvBlock({
    LUMOAUTH_URL: baseUrl,
    NEXT_PUBLIC_LUMOAUTH_DOMAIN: baseUrl,
    NEXT_PUBLIC_LUMOAUTH_ORG_ID: orgA.orgId,
    NEXT_PUBLIC_LUMOAUTH_CLIENT_ID: assistantClient.clientId,
    LUMOAUTH_CLIENT_SECRET: assistantClient.secret,
    LUMOAUTH_SECRET: cookieSecret,
    WIKI_ORG_ID: orgB.orgId,
    WIKI_ISSUER: wikiIssuer,
    WIKI_CLIENT_ID: wikiClient.clientId,
    WIKI_CLIENT_SECRET: wikiClient.secret,
    WIKI_RESOURCE_URI: wikiResourceUri,
    WIKI_API_URL: process.env.WIKI_API_URL || wikiResourceUri,
    TEST_USER_EMAIL: testEmail,
    TEST_USER_PASSWORD: employee.created && !configuredPassword ? testPassword : undefined,
  });
  const unknown = [
    !assistantClient.secret && !process.env.LUMOAUTH_CLIENT_SECRET && 'LUMOAUTH_CLIENT_SECRET',
    !wikiClient.secret && !process.env.WIKI_CLIENT_SECRET && 'WIKI_CLIENT_SECRET',
  ].filter(Boolean);
  if (unknown.length > 0) {
    console.log(
      `\n${unknown.join(' and ')}: LumoAuth shows a client secret only once. ` +
        'Run `npm run seed -- --rotate-secrets` to issue new ones.',
    );
  }

  // Cross App Access per-client toggles, grant policies, and trusted issuers are
  // trust decisions configured on the Cross-app access page of each portal.
  console.log(`
Next: complete the two Cross App Access trust links in the portal (takes 1 minute):

1. Organization A (${orgA.orgId}) -> ${orgA.portalUrl}/delegation
   - Step 3 (Applications): turn on "Can obtain assertions" for "Deskmate Assistant" (${assistantClient.clientId}) and save.
   - Step 4 (Which app may reach which service): click "Add your first policy":
       Application:                 Deskmate Assistant
       Target authorization server: ${wikiIssuer}
       Client ID at the target:     ${wikiClient.clientId}
       Allowed scopes:              wiki:read

2. Organization B (${orgB.orgId}) -> ${orgB.portalUrl}/delegation
   - Step 3 (Applications): turn on "Can redeem assertions" for "Northwind Wiki" (${wikiClient.clientId}) and save.
   - Step 2 (Trusted identity providers): click "Register your first provider":
       Issuer URL:                  ${orgA.issuer}
       Keys (JWKS URL):             (leave empty — resolved through OIDC discovery)
       Who may redeem these assertions: Northwind Wiki (${wikiClient.clientId})

Then start both parts with: npm run dev
`);
}

main().catch((err) => {
  console.error('\nSeed failed:', err.message);
  process.exit(1);
});
