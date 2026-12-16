#!/usr/bin/env node
// Idempotent LumoAuth setup for Cartwise.
//
// Creates or updates:
//   1. Personal Agent Protocol settings for the organization (company domain,
//      orders:read and orders:write scopes, Direct and Device Sign-In, OpenAPI
//      interface, browser-session endpoint, and hosted tasks/feedback).
//   2. A confidential OAuth application ("Cartwise Shop API") whose allowed
//      scopes include `poppy:verify`.
//   3. A fictional test customer account (`maya.chen@example.com`).
//
// Running this script twice creates no duplicates.
//
// Required API key scopes:
//   admin:settings:read, admin:settings:write, admin:clients:read,
//   admin:clients:write, admin:users:read, admin:users:write

import { randomBytes } from 'node:crypto';
import { call, customDomain, ensure, orgId, portalUrl, printEnv, requireAdminConfig } from './admin.mjs';

requireAdminConfig();

const companyDomain = (process.env.COMPANY_DOMAIN || 'shop.example.com').trim().toLowerCase();
const customerEmail = (process.env.CARTWISE_CUSTOMER_EMAIL || 'maya.chen@example.com').trim().toLowerCase();
const configuredPassword = (process.env.CARTWISE_CUSTOMER_PASSWORD || '').trim();

console.log(`Seeding Cartwise into organization "${orgId || customDomain}"...`);

// 1. Turn on Personal Agent Protocol with Cartwise's domain, scopes, and interfaces.
await call('PUT', '/admin/personal-agent-protocol', {
  enabled: true,
  issuer: customDomain || null,
  organization: {
    name: 'Cartwise',
  },
  domains: [companyDomain],
  sign_in: {
    enabled: true,
    device: true,
  },
  // Personal agents read each description and scope hint to choose the smallest
  // set of scopes for the user's request.
  scopes: {
    'orders:read': {
      description: 'See your Cartwise coffee orders and delivery status. Needed to check past orders.',
      changes: 'none',
      personal_data: true,
    },
    'orders:write': {
      description: 'Place new Cartwise coffee orders or cancel an existing order. Needed for any change to your orders.',
      changes: 'irreversible',
      personal_data: true,
    },
  },
  apis: [
    {
      type: 'openapi',
      url: `https://${companyDomain}/openapi.json`,
      description: 'Cartwise coffee catalog, shopping cart, and customer orders API',
    },
  ],
  web: {
    listed: true,
    browser_session_endpoint: `https://${companyDomain}/poppy/browser-session`,
  },
  tasks: {
    mode: 'hosted',
    feedback: 'hosted',
    excluded_tasks: [
      { task: 'Close an account' },
      {
        task: 'Pay with a gift card',
        alternative: {
          instructions: 'Gift cards are redeemed at checkout on the Cartwise website.',
          references: [{ type: 'web', url: `https://${companyDomain}/checkout` }],
        },
      },
    ],
  },
  sessions: {
    refuse_account_change: true,
    idle_days: 30,
  },
});

const { data: protocol } = await call('GET', '/admin/personal-agent-protocol');
console.log(
  `[ok] Personal Agent Protocol is ${protocol.active ? 'active' : 'configured'} for ${protocol.settings.domains.join(', ')}`,
);
for (const doc of protocol.documents ?? []) {
  console.log(`     serve ${doc.serve_at.poppy_json}`);
  console.log(`      from ${doc.hosted.poppy_json}`);
}

// 2. Ensure the confidential application that verifies Poppy-Session headers.
const { item: shopClient, created: clientCreated } = await ensure(
  '/admin/clients',
  (client) => client.name === 'Cartwise Shop API',
  {
    name: 'Cartwise Shop API',
    isConfidential: true,
    grantTypes: ['client_credentials'],
    scopes: ['poppy:verify'],
  },
);
// Guarantee `poppy:verify` even if the application already existed before this run.
await call('PATCH', `/admin/clients/${shopClient.clientId}`, {
  scopes: ['poppy:verify'],
});
console.log(
  `[ok] Confidential application "${shopClient.name}" (${shopClient.clientId}) ${clientCreated ? 'created' : 'already exists'} with poppy:verify`,
);

// 3. Ensure the fictional test customer account for sign-in during the walkthrough.
const generatedPassword = configuredPassword || `Cartwise-${randomBytes(10).toString('base64url')}#9a`;
const { item: customer, created: customerCreated } = await ensure(
  '/admin/users',
  (user) => (user.email || '').toLowerCase() === customerEmail,
  {
    email: customerEmail,
    name: 'Maya Chen',
    givenName: 'Maya',
    familyName: 'Chen',
    password: generatedPassword,
    emailVerified: true,
  },
);
console.log(
  `[ok] Test customer ${customer.email} (${customer.id}) ${customerCreated ? 'created' : 'already exists'}`,
);
if (customerCreated && !configuredPassword) {
  console.log('     The script made a password. It is shown once, with the values below.');
}

printEnv({
  COMPANY_DOMAIN: companyDomain,
  LUMOAUTH_CLIENT_ID: shopClient.clientId,
  ...(shopClient.secret ? { LUMOAUTH_CLIENT_SECRET: shopClient.secret } : {}),
  CARTWISE_CUSTOMER_EMAIL: customerEmail,
  ...(customerCreated && !configuredPassword ? { CARTWISE_CUSTOMER_PASSWORD: generatedPassword } : {}),
});

if (!shopClient.secret) {
  console.log(
    `\nNote: LUMOAUTH_CLIENT_SECRET is shown only when the application is first created.\n` +
      `Keep your saved secret or rotate it at ${portalUrl('applications')}`,
  );
}
console.log(`\nPortal pages:\n  Personal agents: ${portalUrl('personal-agents')}\n  Applications:    ${portalUrl('applications')}\n  Users:           ${portalUrl('users')}`);
