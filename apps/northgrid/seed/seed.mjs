#!/usr/bin/env node
/**
 * Idempotent seed script for Northgrid (`npm run seed`).
 *
 * Calls real LumoAuth Admin API endpoints to configure:
 *   1. "Northgrid Wiki" OIDC confidential application (PKCE, JWT access tokens,
 *      post-logout redirect URI, and optional back-channel logout URI)
 *   2. Organization MFA policy (`PUT /admin/policies/mfa`)
 *   3. Employee department groups (`engineering`, `finance`, `it-admins`)
 *   4. Sample Northgrid employee accounts for Ada Lindholm and Omar Hassan
 *      (leaving Tessa Brooks in OpenLDAP only so her first sign-in tests JIT)
 *   5. Outbound SCIM 2.0 target (`PATCH /admin/settings/scim`) when ERP_PUBLIC_URL
 *      holds a public `https://` address
 *   6. Live inspection of public OIDC JWKS and SAML IdP Metadata XML
 *
 * Also prints the exact Portal URLs and copy-paste values for resources that
 * LumoAuth manages exclusively in the Portal (LDAP directory connection,
 * SAML 2.0 application, signing key rotation / KMS, and HRIS sync).
 *
 * Running this script twice creates no duplicates.
 */

import { createHash, randomBytes } from 'node:crypto';
import {
  createAdminClient,
  isPublicHttpsUrl,
  loadEnvFile,
  printEnvBlock,
  traceStep,
} from './admin.mjs';

loadEnvFile();

const baseUrl = (process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
const orgId = process.env.LUMOAUTH_ORG_ID?.trim();
const apiKey = process.env.LUMOAUTH_API_KEY?.trim();

if (!orgId || !apiKey) {
  console.error('Missing LUMOAUTH_ORG_ID or LUMOAUTH_API_KEY in .env.');
  console.error('1. Copy .env.example to .env');
  console.error(`2. Create an API key at ${baseUrl}/orgs/${orgId || '<org>'}/portal/settings/api-keys/create`);
  console.error('   Required scopes: admin:clients:read, admin:clients:write, admin:users:read,');
  console.error('   admin:users:write, admin:groups:read, admin:groups:write, admin:settings:read, admin:settings:write,');
  console.error('   admin:sessions:write');
  process.exit(1);
}

const wikiLocalUrl = (process.env.WIKI_URL || `http://localhost:${process.env.WIKI_PORT || 3000}`).replace(/\/+$/, '');
const wikiPublicUrl = process.env.WIKI_PUBLIC_URL?.trim().replace(/\/+$/, '') || '';
const erpLocalUrl = (process.env.ERP_SP_URL || `http://localhost:${process.env.ERP_PORT || 4100}`).replace(/\/+$/, '');
const erpPublicUrl = process.env.ERP_PUBLIC_URL?.trim().replace(/\/+$/, '') || '';
const erpBaseForMetadata = isPublicHttpsUrl(erpPublicUrl) ? erpPublicUrl : erpLocalUrl;
const erpEntityId = process.env.ERP_ENTITY_ID?.trim() || `${erpBaseForMetadata}/saml/metadata`;

const lumoAuthSecret = process.env.LUMOAUTH_SECRET?.trim() || randomBytes(32).toString('hex');
const erpSessionSecret = process.env.ERP_SESSION_SECRET?.trim() || randomBytes(32).toString('hex');
const erpStatusToken = process.env.ERP_STATUS_TOKEN?.trim() || randomBytes(24).toString('hex');
const demoPassword = process.env.DEMO_PASSWORD?.trim() || `${randomBytes(12).toString('base64url')}#Aa1`;
const scimOutboundToken = process.env.SCIM_OUTBOUND_TOKEN?.trim() || `ng_scim_${randomBytes(24).toString('hex')}`;

const admin = createAdminClient({ baseUrl, orgId, apiKey });

const GROUPS = [
  { name: 'Engineering', slug: 'engineering', description: 'Northgrid engineering staff' },
  { name: 'Finance', slug: 'finance', description: 'Northgrid finance and ERP users' },
  { name: 'IT Administrators', slug: 'it-admins', description: 'Northgrid identity and infrastructure admins' },
];

// Tessa Brooks (`tessa.brooks@northgrid.example.com`, uid=tessa) is intentionally
// present only in `directory/users.ldif` so her first LDAP sign-in demonstrates
// Just-In-Time (JIT) provisioning.
const SEEDED_EMPLOYEES = [
  {
    email: 'ada.lindholm@northgrid.example.com',
    username: 'ada',
    name: 'Ada Lindholm',
    givenName: 'Ada',
    familyName: 'Lindholm',
    groups: ['engineering', 'it-admins'],
  },
  {
    email: 'omar.hassan@northgrid.example.com',
    username: 'omar',
    name: 'Omar Hassan',
    givenName: 'Omar',
    familyName: 'Hassan',
    groups: ['finance'],
  },
];

function extractXmlText(xml, localName) {
  const re = new RegExp(`<(?:[\\w-]+:)?${localName}[^>]*>([\\s\\S]*?)</(?:[\\w-]+:)?${localName}>`, 'i');
  const match = xml.match(re);
  return match ? match[1].trim() : null;
}

function extractXmlAttr(xml, localName, attrName) {
  const re = new RegExp(`<(?:[\\w-]+:)?${localName}[^>]*\\b${attrName}="([^"]+)"`, 'i');
  const match = xml.match(re);
  return match ? match[1] : null;
}

function certSha256(base64Cert) {
  const der = Buffer.from(base64Cert.replace(/\s+/g, ''), 'base64');
  return createHash('sha256').update(der).digest('hex').match(/.{2}/g).join(':').toUpperCase();
}

async function main() {
  console.log(`Seeding Northgrid in LumoAuth organization "${orgId}" (${baseUrl})...`);

  // 1. OIDC application: Northgrid Wiki
  const redirectUris = [`${wikiLocalUrl}/api/auth/callback`];
  const postLogoutRedirectUris = [`${wikiLocalUrl}/`];
  const allowedOrigins = [wikiLocalUrl];

  if (isPublicHttpsUrl(wikiPublicUrl)) {
    redirectUris.push(`${wikiPublicUrl}/api/auth/callback`);
    postLogoutRedirectUris.push(`${wikiPublicUrl}/`);
    allowedOrigins.push(wikiPublicUrl);
  }

  const wikiClientBody = {
    name: 'Northgrid Wiki',
    isConfidential: true,
    requiresPkce: true,
    accessTokenFormat: 'jwt',
    grantTypes: ['authorization_code', 'refresh_token'],
    scopes: ['openid', 'profile', 'email'],
    redirectUris,
    postLogoutRedirectUris,
    allowedOrigins,
    ...(isPublicHttpsUrl(wikiPublicUrl)
      ? { backchannelLogoutUri: `${wikiPublicUrl}/api/auth/backchannel-logout` }
      : {}),
  };

  const { item: wikiClient, created: wikiCreated } = await admin.ensure(
    '/admin/clients',
    (client) => client.name === 'Northgrid Wiki',
    wikiClientBody,
  );

  // Reconcile redirect and logout URIs on repeated runs without recreating the client.
  await admin.call('PATCH', `/admin/clients/${encodeURIComponent(wikiClient.clientId)}`, {
    redirectUris,
    postLogoutRedirectUris,
    allowedOrigins,
    accessTokenFormat: 'jwt',
    requiresPkce: true,
    ...(isPublicHttpsUrl(wikiPublicUrl)
      ? { backchannelLogoutUri: `${wikiPublicUrl}/api/auth/backchannel-logout` }
      : {}),
  });

  // LumoAuth shows a client secret once. Without it in .env, replace it.
  let clientSecret = wikiClient.secret || process.env.LUMOAUTH_CLIENT_SECRET?.trim() || '';
  if (!clientSecret) {
    const rotated = await admin.call('POST', `/admin/clients/${encodeURIComponent(wikiClient.clientId)}/rotate-secret`);
    clientSecret = rotated.data.secret;
  }
  traceStep({
    step: '1',
    title: `${wikiCreated ? 'Created' : 'Reconciled'} OIDC application "Northgrid Wiki"`,
    method: wikiCreated ? 'POST' : 'PATCH',
    url: `${admin.api}/admin/clients${wikiCreated ? '' : `/${wikiClient.clientId}`}`,
    status: wikiCreated ? 201 : 200,
    note:
      `clientId=${wikiClient.clientId}, accessTokenFormat=jwt, postLogoutRedirectUris=${postLogoutRedirectUris.join(', ')}` +
      (isPublicHttpsUrl(wikiPublicUrl) ? `, backchannelLogoutUri=${wikiPublicUrl}/api/auth/backchannel-logout` : ''),
    docs: 'https://docs.lumoauth.dev/oauth/logout',
  });

  // 2. Organization MFA policy
  const mfaPolicy = await admin.call('PUT', '/admin/policies/mfa', {
    requirement: 'required',
    allowed_factors: ['passkey', 'totp'],
    passwordless_passkey: true,
    required_factor_count: 1,
    grace_period_days: 14,
    remind_interval_days: 7,
    trusted_device_days: 30,
  });
  traceStep({
    step: '2',
    title: 'Configured MFA policy (second factor required after directory password)',
    method: 'PUT',
    url: `${admin.api}/admin/policies/mfa`,
    status: 200,
    note: `requirement=${mfaPolicy?.data?.requirement ?? 'required'}, allowed_factors=${(mfaPolicy?.data?.allowed_factors ?? ['passkey', 'totp']).join(', ')}, grace_period_days=${mfaPolicy?.data?.grace_period_days ?? 14}`,
    docs: 'https://docs.lumoauth.dev/user-guide/authentication/mfa',
  });

  // 3. Employee groups
  const groupSummary = [];
  for (const group of GROUPS) {
    const { item, created } = await admin.ensure(
      '/admin/groups',
      (existing) => existing.slug === group.slug || existing.name === group.name,
      group,
    );
    groupSummary.push(`${item.slug ?? group.slug} (${created ? 'created' : 'existing'})`);
  }
  traceStep({
    step: '3',
    title: 'Ensured Northgrid department groups',
    method: 'POST',
    url: `${admin.api}/admin/groups`,
    status: 200,
    note: groupSummary.join(', '),
    docs: 'https://docs.lumoauth.dev/user-guide/access-control/groups',
  });

  // 4. Seeded sample employees (Ada + Omar; Tessa stays LDAP-only for JIT demo)
  const userSummary = [];
  let createdUsers = 0;
  for (const emp of SEEDED_EMPLOYEES) {
    const { item: user, created } = await admin.ensure(
      '/admin/users',
      (existing) => existing.email?.toLowerCase() === emp.email.toLowerCase(),
      {
        email: emp.email,
        username: emp.username,
        name: emp.name,
        givenName: emp.givenName,
        familyName: emp.familyName,
        password: demoPassword,
        emailVerified: true,
        isActive: true,
        groups: emp.groups,
      },
    );
    await admin.call('PUT', `/admin/users/${encodeURIComponent(user.id)}/groups`, {
      groups: emp.groups,
    });
    if (created) createdUsers += 1;
    userSummary.push(`${emp.email} (${created ? 'created' : 'existing'}, groups=${emp.groups.join('+')})`);
  }
  traceStep({
    step: '4',
    title: 'Ensured sample employees Ada Lindholm and Omar Hassan',
    method: 'POST',
    url: `${admin.api}/admin/users`,
    status: 200,
    note: `${userSummary.join('; ')}. Tessa Brooks stays in OpenLDAP only for JIT sign-in.`,
    docs: 'https://docs.lumoauth.dev/api-reference/users',
  });

  // 5. Outbound SCIM 2.0 target (requires public HTTPS endpoint on LumoAuth)
  if (isPublicHttpsUrl(erpPublicUrl)) {
    const scimEndpoint = `${erpPublicUrl}/scim/v2`;
    await admin.call('PATCH', '/admin/settings/scim', {
      outbound: {
        enabled: true,
        preset: null,
        endpoint_url: scimEndpoint,
        auth_type: 'bearer',
        bearer_token: scimOutboundToken,
        push_user_creates: true,
        push_user_updates: true,
        push_user_deletes: true,
        push_group_changes: true,
        sync_on_login: true,
        // Repairs what the ERP missed while it was not running.
        batch_sync_enabled: true,
        batch_sync_interval: 'hourly',
      },
    });
    traceStep({
      step: '5',
      title: 'Configured Outbound SCIM 2.0 target pointing at Northgrid ERP',
      method: 'PATCH',
      url: `${admin.api}/admin/settings/scim`,
      status: 200,
      note: `endpoint_url=${scimEndpoint}, auth_type=bearer (token encrypted at rest by LumoAuth)`,
      docs: 'https://docs.lumoauth.dev/integrations/scim-presets',
    });
  } else {
    traceStep({
      step: '5',
      title: 'Skipped Outbound SCIM Admin API write (ERP_PUBLIC_URL is not a public https:// address)',
      note:
        'LumoAuth verifies TLS on outbound SCIM targets and rejects localhost or plain http URLs. ' +
        'Set ERP_PUBLIC_URL=https://<your-erp-tunnel> in .env and re-run `npm run seed`, ' +
        'or run `npm run leaver:deactivate` to test the local SCIM receiver directly.',
      docs: 'https://docs.lumoauth.dev/integrations/scim-presets',
    });
  }

  // 6. Inspect public OIDC JWKS and SAML IdP metadata
  const jwksRes = await fetch(admin.jwksUrl);
  const jwks = jwksRes.ok ? await jwksRes.json() : { keys: [] };
  const keySummary = (jwks.keys ?? []).map((k) => `${k.kid} (${k.alg || k.kty})`).join(', ') || 'none returned';
  traceStep({
    step: '6a',
    title: 'Read active OIDC signing keys from JWKS',
    method: 'GET',
    url: admin.jwksUrl,
    status: jwksRes.status,
    note: `Published keys: ${keySummary}`,
    docs: 'https://docs.lumoauth.dev/user-guide/applications/signing-keys',
  });

  const samlMetaRes = await fetch(admin.samlIdpMetadataUrl);
  const samlMetaXml = samlMetaRes.ok ? await samlMetaRes.text() : '';
  const idpEntityId = extractXmlAttr(samlMetaXml, 'EntityDescriptor', 'entityID');
  const idpSsoUrl = extractXmlAttr(samlMetaXml, 'SingleSignOnService', 'Location');
  const idpSloUrl = extractXmlAttr(samlMetaXml, 'SingleLogoutService', 'Location');
  const idpCert = extractXmlText(samlMetaXml, 'X509Certificate');
  traceStep({
    step: '6b',
    title: 'Read LumoAuth SAML 2.0 IdP Metadata XML',
    method: 'GET',
    url: admin.samlIdpMetadataUrl,
    status: samlMetaRes.status,
    note: samlMetaRes.ok
      ? `entityID=${idpEntityId}, SSO=${idpSsoUrl}, SLO=${idpSloUrl}, cert SHA-256=${idpCert ? certSha256(idpCert) : 'missing'}`
      : 'Could not fetch SAML metadata yet.',
    docs: 'https://docs.lumoauth.dev/saml/metadata',
  });

  // 7. Print Portal-only completion steps (honest about what has no Admin API)
  console.log('\n====================================================================');
  console.log('Portal steps to finish enterprise IdP setup (no Admin API endpoints)');
  console.log('====================================================================');
  console.log(`\n1. SAML 2.0 Application ("Northgrid ERP"):`);
  console.log(`   Open: ${admin.portalUrl}/applications/saml/create`);
  console.log(`   - Application name: Northgrid ERP`);
  console.log(`   - Entity ID:        ${erpEntityId}`);
  console.log(`   - ACS URL:          ${erpPublicUrl || 'https://<your-erp-tunnel>'}/saml/acs`);
  console.log(`   - SLO URL:          ${erpPublicUrl || 'https://<your-erp-tunnel>'}/saml/slo`);
  console.log(`   - NameID format:    Email address (urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress)`);
  console.log(`   - NameID source:    Email`);
  console.log(`   - SP certificate:   Start the ERP (\`npm run dev\`) and paste the PEM from ${erpLocalUrl}/saml/cert.pem`);
  console.log('                       (Required for SAML Single Logout and signed AuthnRequests.)');

  console.log(`\n2. LDAP Directory Connection (OpenLDAP):`);
  console.log(`   Open: ${admin.portalUrl}/ldap/create`);
  console.log(`   - Display name:     Northgrid Directory`);
  console.log(`   - LDAP server URL:  ldaps://<public-ldap-host>:636 (a public host name with a certificate from a public authority)`);
  console.log(`   - Base DN:          ${process.env.LDAP_BASE_DN || 'dc=northgrid,dc=example,dc=com'}`);
  console.log(`   - Bind DN:          ${process.env.LDAP_BIND_DN || 'cn=readonly,dc=northgrid,dc=example,dc=com'}`);
  console.log(`   - User filter:      (uid={username})`);
  console.log(`   - Attributes:       username uid, email mail, name displayName, given name givenName, surname sn`);
  console.log('   - Link existing account: lumo users identities link ada.lindholm@northgrid.example.com --ldap-config <id> --dn "uid=ada,ou=people,dc=northgrid,dc=example,dc=com" --ldap-only');

  console.log(`\n3. Signing Key Rotation & KMS (zero downtime):`);
  console.log(`   Open: ${admin.portalUrl}/signing-keys`);
  console.log('   Click Rotate on the primary key (or add an AWS KMS / GCP KMS / Azure Key Vault key),');
  console.log('   then run `npm run keys:inspect` or `npm run keys:watch` to observe both keys in JWKS.');

  console.log(`\n4. HRIS Sync (optional automated leaver offboarding):`);
  console.log(`   Open: ${admin.portalUrl}/integrations/hris`);
  console.log('   Or run `npm run leaver:deactivate` to block Omar Hassan via Admin API and push SCIM active=false.');

  printEnvBlock({
    NEXT_PUBLIC_LUMOAUTH_DOMAIN: baseUrl,
    NEXT_PUBLIC_LUMOAUTH_ORG_ID: orgId,
    NEXT_PUBLIC_LUMOAUTH_CLIENT_ID: wikiClient.clientId,
    LUMOAUTH_CLIENT_SECRET: clientSecret,
    LUMOAUTH_SECRET: lumoAuthSecret,
    ERP_ENTITY_ID: erpEntityId,
    SCIM_OUTBOUND_TOKEN: scimOutboundToken,
    ERP_STATUS_TOKEN: erpStatusToken,
    ERP_SESSION_SECRET: erpSessionSecret,
    DEMO_PASSWORD: createdUsers > 0 ? demoPassword : process.env.DEMO_PASSWORD?.trim(),
  });
  console.log('\nDEMO_PASSWORD is the LumoAuth password of Ada Lindholm and Omar Hassan.');
}

main().catch((err) => {
  console.error('\nSeed failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
