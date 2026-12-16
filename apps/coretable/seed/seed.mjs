#!/usr/bin/env node
/**
 * Idempotent seed script for Coretable (B2B SaaS on LumoAuth).
 *
 * Usage:
 *   cp .env.example .env
 *   # Fill LUMOAUTH_URL, LUMOAUTH_ORG_ID, and LUMOAUTH_API_KEY
 *   npm run seed
 *
 * Running this script twice creates no duplicate organizations, roles, users,
 * applications, or webhooks.
 */

import { randomBytes } from 'node:crypto';
import { ApiError, createAdminClient, loadEnvFile, printEnvBlock } from './admin.mjs';

loadEnvFile();

const baseUrl = (process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
const orgId = process.env.LUMOAUTH_ORG_ID?.trim();
const apiKey = process.env.LUMOAUTH_API_KEY?.trim();
const webPort = process.env.WEB_PORT || '3000';
const webOrigin = `http://localhost:${webPort}`;
const samlMetadataUrl = `${(process.env.SAML_IDP_URL || 'http://localhost:8080').replace(/\/+$/, '')}/simplesaml/saml2/idp/metadata.php`;

if (!orgId || !apiKey) {
  console.error('Missing LUMOAUTH_ORG_ID or LUMOAUTH_API_KEY in .env.');
  console.error('1. Copy .env.example to .env');
  console.error('2. Set LUMOAUTH_ORG_ID to your sandbox organization slug');
  console.error('3. Create an Admin API key at https://app.lumoauth.dev/orgs/<org>/portal/settings/api-keys/create');
  process.exit(1);
}

const admin = createAdminClient({ baseUrl, orgId, apiKey });

const CUSTOMER_ORGS = [
  {
    slug: 'acme',
    name: 'Acme',
    displayName: 'Acme Corp',
    description: 'Enterprise customer signing in with SAML 2.0 and provisioning via SCIM 2.0.',
    metadata: { plan: 'enterprise', sso: 'saml', domain: 'acme.test', scim: true },
  },
  {
    slug: 'globex',
    name: 'Globex',
    displayName: 'Globex Industries',
    description: 'Enterprise customer signing in with OpenID Connect.',
    metadata: { plan: 'enterprise', sso: 'oidc', domain: 'globex.test', scim: false },
  },
  {
    slug: 'northwind-studio',
    name: 'Northwind Studio',
    displayName: 'Northwind Studio',
    description: 'Five-person design studio using email and password.',
    metadata: { plan: 'team', sso: 'password', domain: 'northwind-studio.test', scim: false },
  },
];

// Top-level organization roles used by SCIM Group provisioning (`admin` is reserved
// at the top level in LumoAuth, so we use `coretable-admin`, `editor`, and `viewer`).
const TOP_LEVEL_ROLES = [
  { slug: 'coretable-admin', name: 'Coretable Administrator', description: 'Top-level role mapped from SCIM admin groups.' },
  { slug: 'editor', name: 'Editor', description: 'Creates and updates projects in Coretable.' },
  { slug: 'viewer', name: 'Viewer', description: 'Reads projects in Coretable.' },
];

// Custom roles added to every customer organization alongside LumoAuth's built-in
// `owner`, `admin`, and `member` customer-organization roles.
const CUSTOMER_ORG_ROLES = [
  { slug: 'editor', name: 'Editor', description: 'Creates and edits projects in this customer organization.' },
  { slug: 'viewer', name: 'Viewer', description: 'Read-only access to projects in this customer organization.' },
];

// Webhook events from LumoAuth's canonical catalogue (`organization.*`, `user.*`, and revocation).
const WEBHOOK_EVENTS = [
  'organization.created',
  'organization.updated',
  'organization.deleted',
  'organization.member.added',
  'organization.member.removed',
  'organization.member.updated',
  'organization.invitation.accepted',
  'user.created',
  'user.updated',
  'user.deleted',
  'user.blocked',
  'user.unblocked',
  'session.revoked',
  'token.revoked',
];

function generatePassword() {
  return `${randomBytes(12).toString('base64url')}#Aa1`;
}

function logStep(label, status, detail = '') {
  console.log(`  [${status}] ${label}${detail ? ` — ${detail}` : ''}`);
}

async function seed() {
  console.log(`Seeding Coretable into ${baseUrl}/orgs/${orgId}\n`);

  const envAdditions = {
    NEXT_PUBLIC_LUMOAUTH_DOMAIN: baseUrl,
    NEXT_PUBLIC_LUMOAUTH_ORG_ID: orgId,
  };

  // ── 1. Confidential OAuth application for Coretable Web ──────────────────
  const desiredClient = {
    name: 'Coretable Web',
    redirectUris: [`${webOrigin}/api/auth/callback`],
    postLogoutRedirectUris: [`${webOrigin}/`],
    allowedOrigins: [webOrigin],
    grantTypes: ['authorization_code', 'refresh_token'],
    scopes: ['openid', 'profile', 'email'],
    isConfidential: true,
    requiresPkce: true,
    // JWT access tokens carry `org_id`, `org_slug`, `org_name`, and `org_role`
    // so Coretable's Express API can enforce customer isolation locally.
    accessTokenFormat: 'jwt',
  };

  const { item: client, created: clientCreated } = await admin.ensure(
    '/admin/clients',
    (c) => c.name === desiredClient.name,
    desiredClient,
  );
  const clientId = client.clientId ?? client.client_id ?? client.id;

  if (!clientCreated) {
    await admin.call('PATCH', `/admin/clients/${encodeURIComponent(clientId)}`, {
      redirectUris: desiredClient.redirectUris,
      postLogoutRedirectUris: desiredClient.postLogoutRedirectUris,
      allowedOrigins: desiredClient.allowedOrigins,
      accessTokenFormat: 'jwt',
    });
  }
  logStep('OAuth client "Coretable Web"', clientCreated ? 'created' : 'exists', `clientId=${clientId} (JWT access tokens)`);

  envAdditions.NEXT_PUBLIC_LUMOAUTH_CLIENT_ID = clientId;
  envAdditions.LUMOAUTH_CLIENT_ID = clientId;
  if (client.secret) {
    // Only the answer to the create call holds the secret.
    envAdditions.LUMOAUTH_CLIENT_SECRET = client.secret;
  } else if (!process.env.LUMOAUTH_CLIENT_SECRET?.trim()) {
    const rotated = await admin.call('POST', `/admin/clients/${encodeURIComponent(clientId)}/rotate-secret`);
    envAdditions.LUMOAUTH_CLIENT_SECRET = rotated.data.secret;
    logStep('Client secret of "Coretable Web"', 'rotated', 'LUMOAUTH_CLIENT_SECRET was not in .env');
  }
  if (!process.env.LUMOAUTH_SECRET) {
    envAdditions.LUMOAUTH_SECRET = randomBytes(32).toString('hex');
  }

  // ── 2. Organization & application branding for Coretable ─────────────────
  await admin.call('PATCH', '/admin/settings/branding', {
    enabled: true,
    primary_color: '#1d4ed8',
    theme: 'light',
    layout: 'split-right',
    welcome_title: 'Sign in to Coretable',
    welcome_subtitle: 'Use your work email for SSO, or sign in with your studio password.',
    split_panel_title: 'One workspace per customer',
    split_panel_subtitle: 'Projects, roles, enterprise SSO, and self-service invitations.',
    apply_to_registration: true,
    apply_to_consent: true,
  });
  await admin.call('PATCH', `/admin/clients/${encodeURIComponent(clientId)}/branding`, {
    login: {
      enabled: true,
      primary_color: '#1d4ed8',
      layout: 'split-right',
      welcome_title: 'Sign in to Coretable',
    },
  });
  logStep('Coretable branding', 'configured', 'organization + Coretable Web login page');

  // ── 3. Allow customer admins to invite colleagues who have no account yet ─
  await admin.call('PATCH', '/admin/organization', {
    settings: { b2b_org_admins_may_invite_new_accounts: true },
  });
  logStep('Customer self-service invitations', 'enabled', 'b2b_org_admins_may_invite_new_accounts=true');

  // ── 4. Top-level roles (used by SCIM Groups) ─────────────────────────────
  for (const role of TOP_LEVEL_ROLES) {
    const { created } = await admin.ensure(
      '/admin/roles',
      (r) => r.slug === role.slug,
      role,
    );
    logStep(`Organization role "${role.slug}"`, created ? 'created' : 'exists');
  }

  // ── 5. Three customer organizations + customer roles (admin, editor, viewer) ─
  const orgRoleMap = new Map();
  for (const org of CUSTOMER_ORGS) {
    const { item: customerOrg, created } = await admin.ensure(
      '/admin/organizations',
      (o) => o.slug === org.slug,
      org,
    );
    logStep(
      `Customer organization "${org.slug}"`,
      created ? 'created' : 'exists',
      `${customerOrg.name} (${customerOrg.id})`,
    );

    // Every customer organization already starts with built-in roles: owner, admin, member.
    // Add `editor` and `viewer` so Coretable enforces admin / editor / viewer in each org.
    for (const role of CUSTOMER_ORG_ROLES) {
      await admin.ensure(
        `/admin/organizations/${encodeURIComponent(org.slug)}/roles`,
        (r) => r.slug === role.slug,
        role,
      );
    }

    const roles = await admin.list(`/admin/organizations/${encodeURIComponent(org.slug)}/roles`);
    orgRoleMap.set(org.slug, new Map(roles.map((r) => [r.slug, r.id])));
    logStep(`  Roles in "${org.slug}"`, 'ready', roles.map((r) => r.slug).join(', '));
  }

  // ── 6. Demo accounts and customer-organization memberships ───────────────
  // `jordan.lee@acme.test` is not here: the first SAML sign-in of the walkthrough
  // creates the account, and `npm run scim:provision` adds it to Acme.
  const demoPassword = process.env.DEMO_PASSWORD?.trim() || generatePassword();
  const createdAccounts = [];

  const demoUsers = [
    {
      email: 'maya.chen@northwind-studio.test',
      name: 'Maya Chen',
      memberships: [
        { org: 'northwind-studio', role: 'admin' },
        { org: 'acme', role: 'editor' },
      ],
    },
    {
      email: 'sam.rivera@northwind-studio.test',
      name: 'Sam Rivera',
      memberships: [{ org: 'northwind-studio', role: 'editor' }],
    },
    {
      email: 'liam.patel@northwind-studio.test',
      name: 'Liam Patel',
      memberships: [{ org: 'northwind-studio', role: 'viewer' }],
    },
    {
      email: 'claire.wong@acme.test',
      name: 'Claire Wong',
      memberships: [{ org: 'acme', role: 'admin' }],
    },
    {
      email: 'diego.santos@globex.test',
      name: 'Diego Santos',
      memberships: [{ org: 'globex', role: 'admin' }],
    },
  ];

  for (const spec of demoUsers) {
    const { item: user, created } = await admin.ensure(
      '/admin/users',
      (u) => u.email?.toLowerCase() === spec.email.toLowerCase(),
      {
        email: spec.email,
        name: spec.name,
        password: demoPassword,
        emailVerified: true,
      },
    );
    if (created) createdAccounts.push(spec.email);

    for (const m of spec.memberships) {
      const roleId = orgRoleMap.get(m.org)?.get(m.role);
      const members = await admin.list(`/admin/organizations/${encodeURIComponent(m.org)}/members`);
      const alreadyMember = members.some(
        (member) => member.user?.id === user.id || member.user?.email?.toLowerCase() === spec.email.toLowerCase(),
      );
      if (!alreadyMember) {
        try {
          await admin.call('POST', `/admin/organizations/${encodeURIComponent(m.org)}/members`, {
            userId: user.id,
            roleId,
          });
        } catch (err) {
          if (!(err instanceof ApiError && err.status === 409)) throw err;
        }
      }
    }

    const summary = spec.memberships.map((m) => `${m.org}:${m.role}`).join(', ');
    logStep(`User ${spec.email}`, created ? 'created' : 'exists', summary);
  }

  // ── 7. Inbound SCIM 2.0 provisioning ─────────────────────────────────────
  const scimSettings = (await admin.call('GET', '/admin/settings/scim'))?.data ?? {};
  const scimAlreadyReady = Boolean(scimSettings?.inbound?.enabled && process.env.SCIM_TOKEN?.trim());

  if (scimAlreadyReady) {
    logStep('Inbound SCIM 2.0', 'exists', `${admin.api}/scim2.0 (keeping current SCIM_TOKEN)`);
  } else {
    const scimToken = randomBytes(32).toString('base64url');
    await admin.call('PATCH', '/admin/settings/scim', {
      inbound: {
        enabled: true,
        bearer_token: scimToken,
      },
    });
    envAdditions.SCIM_TOKEN = scimToken;
    logStep('Inbound SCIM 2.0', 'enabled', `${admin.api}/scim2.0`);
  }

  // ── 8. Signed webhook for organization.* and user.* ──────────────────────
  const webhookPublicUrl = process.env.WEBHOOK_PUBLIC_URL?.trim();
  if (webhookPublicUrl && webhookPublicUrl.startsWith('https://')) {
    const { item: webhook, created } = await admin.ensure(
      '/admin/webhooks',
      (w) => w.url === webhookPublicUrl,
      {
        url: webhookPublicUrl,
        events: WEBHOOK_EVENTS,
        isActive: true,
        type: 'custom',
      },
    );
    logStep('Webhook receiver', created ? 'created' : 'exists', `${webhookPublicUrl} (${WEBHOOK_EVENTS.length} events)`);
    if (created) {
      // Only the answer to the create call holds the signing secret.
      envAdditions.LUMOAUTH_WEBHOOK_SECRET = webhook.secret;
    } else if (!process.env.LUMOAUTH_WEBHOOK_SECRET?.trim()) {
      const rotated = await admin.call('POST', `/admin/webhooks/${webhook.id}/rotate-secret`);
      envAdditions.LUMOAUTH_WEBHOOK_SECRET = rotated.data.secret;
      logStep('Webhook signing secret', 'rotated', 'LUMOAUTH_WEBHOOK_SECRET was not in .env');
    }
  } else {
    logStep(
      'Webhook receiver',
      'skipped (local)',
      'LumoAuth requires a public https:// URL; set WEBHOOK_PUBLIC_URL to the address of /webhooks',
    );
  }

  // ── 9. Print env additions and Portal SSO steps ──────────────────────────
  if (createdAccounts.length > 0) envAdditions.DEMO_PASSWORD = demoPassword;
  printEnvBlock(envAdditions);

  if (createdAccounts.length > 0) {
    console.log('\n# DEMO_PASSWORD signs in these new demo accounts:');
    console.log(`#   ${createdAccounts.join(', ')}`);
  }

  console.log('\n# Enterprise SSO connections are created in the LumoAuth Portal, not through the Admin API.');
  console.log('# 1. Acme, SAML 2.0 (acme.test)');
  console.log('#    Metadata:   docker compose up -d saml-idp');
  console.log(`#                curl ${samlMetadataUrl}`);
  console.log(`#    Portal:     ${admin.portalUrl}/saml-idps/new`);
  console.log('#                Paste the metadata XML, choose "Fetch from metadata URL", set "Allowed email domains" to acme.test');
  console.log('#                and turn on "Send people with these email domains here".');
  console.log('# 2. Globex, OpenID Connect (globex.test), optional');
  console.log(`#    Portal:     ${admin.portalUrl}/oidc-idps/new`);
  console.log(`#    Callback:   ${baseUrl}/orgs/${orgId}/oidc/rp/callback`);

  console.log('\n# Customer Admin Portal links (for owners and admins of each customer organization):');
  for (const org of CUSTOMER_ORGS) {
    console.log(`#   ${org.name.padEnd(18)} ${baseUrl}/b2b/${orgId}/${org.slug}/`);
  }
}

seed().catch((err) => {
  console.error('\nSeed failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
