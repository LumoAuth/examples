#!/usr/bin/env node
// Creates everything that Carepoint uses in your LumoAuth organization:
//   1. ABAC attribute definitions (user, resource, and environment)
//   2. Two clinicians, a privacy officer, and a patient (all fictional)
//   3. The permission and the role of the privacy officer
//   4. ABAC policies (care teams, override in an emergency, legal hold)
//   5. The confidential OAuth application of the portal
//   6. A webhook, when BREAK_GLASS_WEBHOOK_URL is a public HTTPS address
//
//   npm run seed                      A second run creates no duplicates.
//   npm run seed -- --new-passwords   Sets and prints new passwords
//   npm run seed -- --new-secret      Rotates the secret of the application
//
// The values of the attributes are not part of this script: LumoAuth accepts
// them only from a signed-in administrator. Carepoint stores them on its
// roster page.

import { randomBytes } from 'node:crypto';
import {
  ApiError,
  api,
  call,
  ensure,
  isPublicHttpsUrl,
  list,
  org,
  portalUrl,
  printEnv,
  requireAdminConfig,
  url,
} from './admin.mjs';

requireAdminConfig();

process.on('uncaughtException', (error) => {
  console.error(`\nSeed failed: ${error.message}`);
  const scopes = error instanceof ApiError && error.body?.details?.required_scopes;
  if (error.status === 403 && scopes) {
    console.error(`Create an API key that has the scope ${scopes.join(', ')}:`);
    console.error(`  ${portalUrl('settings/api-keys')}`);
  }
  process.exit(1);
});

const appUrl = (process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '');
const newPasswords = process.argv.includes('--new-passwords');
const newSecret = process.argv.includes('--new-secret');

console.log(`Seeding Carepoint in ${api}`);

// ---------------------------------------------------------------------------
// 1. ABAC attribute definitions (slugs are unique per organization)
// ---------------------------------------------------------------------------
const attributeDefinitions = [
  {
    name: 'Clinical department',
    slug: 'department',
    attributeType: 'user',
    dataType: 'string',
    description:
      'The hospital department that the clinician works in (for example cardiology or oncology).',
  },
  {
    name: 'On shift',
    slug: 'on_shift',
    attributeType: 'user',
    dataType: 'boolean',
    description: 'Whether the clinician is currently on an active hospital shift.',
    defaultValue: false,
  },
  {
    name: 'Clinician care team',
    slug: 'care_team',
    attributeType: 'user',
    dataType: 'string',
    description: 'The care team that the clinician is assigned to (for example cardiology-ward-a).',
  },
  {
    name: 'Break-glass eligible',
    slug: 'break_glass_eligible',
    attributeType: 'user',
    dataType: 'boolean',
    description: 'Whether the clinician may invoke an audited emergency break-glass override.',
    defaultValue: false,
  },
  {
    name: 'Patient record care team',
    slug: 'record_care_team',
    attributeType: 'resource',
    dataType: 'string',
    description: 'The care team assigned to a patient record.',
  },
  {
    name: 'Patient record department',
    slug: 'record_department',
    attributeType: 'resource',
    dataType: 'string',
    description: 'The hospital department that owns the patient record.',
  },
  {
    name: 'Legal hold',
    slug: 'legal_hold',
    attributeType: 'resource',
    dataType: 'boolean',
    description: 'Blocks routine reads and writes while the record is under regulatory legal hold.',
    defaultValue: false,
  },
  {
    name: 'Network zone',
    slug: 'network_zone',
    attributeType: 'environment',
    dataType: 'string',
    description: 'Network of the clinician, as the Records API sees it (hospital or external).',
    defaultValue: 'external',
  },
  {
    name: 'Break-glass active',
    slug: 'break_glass_active',
    attributeType: 'environment',
    dataType: 'boolean',
    description:
      'True only while the Records API holds a valid override for this clinician and record.',
    defaultValue: false,
  },
];

let createdAttrs = 0;
for (const def of attributeDefinitions) {
  const { created } = await ensure('/abac/attributes', (a) => a.slug === def.slug, def);
  if (created) createdAttrs++;
}
console.log(
  `ABAC attribute definitions: ${attributeDefinitions.length} ready (${createdAttrs} created).`,
);

// ---------------------------------------------------------------------------
// 2. People of the fictional Northwind General Hospital
// ---------------------------------------------------------------------------
const people = [
  ['CLINICIAN_ELENA', 'elena.rossi@northwind-health.example.com', 'Elena', 'Rossi', 'Dr. '],
  ['CLINICIAN_MARCUS', 'marcus.cole@northwind-health.example.com', 'Marcus', 'Cole', 'Dr. '],
  ['PRIVACY_OFFICER', 'priya.nair@northwind-health.example.com', 'Priya', 'Nair', ''],
  ['PATIENT_SOFIA', 'sofia.lindqvist@example.com', 'Sofia', 'Lindqvist', ''],
];

const peopleEnv = {};
let createdUsers = 0;
for (const [key, email, givenName, familyName, title] of people) {
  const password = `${randomBytes(18).toString('base64url')}#Aa1`;
  const { item, created } = await ensure(
    `/admin/users?search=${encodeURIComponent(email)}`,
    (u) => u.email?.toLowerCase() === email,
    {
      email,
      name: `${title}${givenName} ${familyName}`,
      givenName,
      familyName,
      password,
      emailVerified: true,
    },
  );
  peopleEnv[`${key}_USER_ID`] = item.id;
  if (created) createdUsers++;
  else if (newPasswords) await call('PUT', `/admin/users/${item.id}/password`, { password });
  if (created || newPasswords) peopleEnv[`${key}_PASSWORD`] = password;
}
console.log(`People: ${people.length} ready (${createdUsers} created).`);

// ---------------------------------------------------------------------------
// 3. The permission and the role of the privacy officer
// ---------------------------------------------------------------------------
const privacyPermission = 'carepoint.privacy.manage';
const { created: permissionCreated } = await ensure(
  '/admin/permissions',
  (p) => p.slug === privacyPermission,
  {
    slug: privacyPermission,
    name: 'Manage privacy in Carepoint',
    description: 'Review overrides, add access policies, and answer GDPR requests.',
  },
);
const { item: role, created: roleCreated } = await ensure(
  '/admin/roles',
  (r) => r.slug === 'carepoint-privacy-officer',
  {
    slug: 'carepoint-privacy-officer',
    name: 'Carepoint privacy officer',
    description: 'Works in the privacy console of Carepoint.',
    permissions: [privacyPermission],
  },
);
const officerId = peopleEnv.PRIVACY_OFFICER_USER_ID;
const officerRoles = (await call('GET', `/admin/users/${officerId}/roles`)).data ?? [];
const assign = !officerRoles.some((r) => r.slug === role.slug);
if (assign) await call('POST', `/admin/users/${officerId}/roles`, { roleSlug: role.slug });
console.log(
  `Privacy officer: permission ${permissionCreated ? 'created' : 'exists'}, role ${roleCreated ? 'created' : 'exists'}, Priya Nair ${assign ? 'has it now' : 'has it already'}.`,
);

// ---------------------------------------------------------------------------
// 4. ABAC policies
// ---------------------------------------------------------------------------
const policies = [
  {
    name: 'Care team cardiology reads and writes records',
    description:
      'A clinician in cardiology on care team cardiology-ward-a, currently on shift and on the hospital network, may read and write cardiology-ward-a patient records.',
    resourceType: 'patient_record',
    action: 'read,write',
    effect: 'allow',
    priority: 100,
    conditions: {
      operator: 'AND',
      conditions: [
        { subject: 'user.department', operator: 'equals', value: 'cardiology' },
        { subject: 'user.care_team', operator: 'equals', value: 'cardiology-ward-a' },
        { subject: 'user.on_shift', operator: 'equals', value: true },
        { subject: 'resource.record_care_team', operator: 'equals', value: 'cardiology-ward-a' },
        { subject: 'environment.network_zone', operator: 'equals', value: 'hospital' },
      ],
    },
  },
  {
    name: 'Care team oncology reads and writes records',
    description:
      'A clinician in oncology on care team oncology-ward-b, currently on shift and on the hospital network, may read and write oncology-ward-b patient records.',
    resourceType: 'patient_record',
    action: 'read,write',
    effect: 'allow',
    priority: 100,
    conditions: {
      operator: 'AND',
      conditions: [
        { subject: 'user.department', operator: 'equals', value: 'oncology' },
        { subject: 'user.care_team', operator: 'equals', value: 'oncology-ward-b' },
        { subject: 'user.on_shift', operator: 'equals', value: true },
        { subject: 'resource.record_care_team', operator: 'equals', value: 'oncology-ward-b' },
        { subject: 'environment.network_zone', operator: 'equals', value: 'hospital' },
      ],
    },
  },
  {
    name: 'Break-glass emergency clinical read',
    description:
      'An eligible clinician may read any record while the Records API holds a valid override.',
    resourceType: 'patient_record',
    action: 'read',
    effect: 'allow',
    priority: 150,
    conditions: {
      operator: 'AND',
      conditions: [
        { subject: 'user.break_glass_eligible', operator: 'equals', value: true },
        { subject: 'environment.break_glass_active', operator: 'equals', value: true },
      ],
    },
  },
  {
    name: 'Deny records on legal hold',
    description:
      'Nobody reads or writes a record on legal hold, not even with an override. A deny wins over every allow.',
    resourceType: 'patient_record',
    action: 'read,write',
    effect: 'deny',
    priority: 200,
    conditions: {
      operator: 'AND',
      conditions: [{ subject: 'resource.legal_hold', operator: 'equals', value: true }],
    },
  },
];

let createdPolicies = 0;
for (const policy of policies) {
  const { created } = await ensure('/abac/policies', (p) => p.name === policy.name, policy);
  if (created) createdPolicies++;
}
console.log(`ABAC policies: ${policies.length} ready (${createdPolicies} created).`);

// ---------------------------------------------------------------------------
// 5. The OAuth application of the portal
// ---------------------------------------------------------------------------
const application = {
  name: 'Carepoint Clinical Portal',
  redirectUris: [`${appUrl}/api/auth/callback`, `${appUrl}/api/auth/elevate/callback`],
  postLogoutRedirectUris: [`${appUrl}/`],
  scopes: ['openid', 'profile', 'email', 'abac:read', 'abac:write'],
  grantTypes: ['authorization_code', 'refresh_token'],
  isConfidential: true,
  requiresPkce: true,
  accessTokenFormat: 'jwt',
};
const { item: client, created: clientCreated } = await ensure(
  '/admin/clients',
  (c) => c.name === application.name,
  application,
);
let clientSecret = client.secret || process.env.LUMOAUTH_CLIENT_SECRET || '';
if (!clientCreated) {
  const current = (await call('GET', `/admin/clients/${client.id}`)).data;
  const same = (a = [], b = []) => a.length === b.length && a.every((x) => b.includes(x));
  if (
    !same(current.redirectUris, application.redirectUris) ||
    !same(current.postLogoutRedirectUris, application.postLogoutRedirectUris) ||
    !same(current.scopes, application.scopes)
  ) {
    const { redirectUris, postLogoutRedirectUris, scopes } = application;
    await call('PATCH', `/admin/clients/${client.id}`, {
      redirectUris,
      postLogoutRedirectUris,
      scopes,
    });
    console.log('Application: addresses and scopes updated.');
  }
  if (newSecret || !clientSecret) {
    clientSecret = (await call('POST', `/admin/clients/${client.id}/rotate-secret`)).data.secret;
    console.log('Application: new client secret.');
  }
}
console.log(`Application: ${client.clientId} ${clientCreated ? 'created' : 'exists'}.`);

// ---------------------------------------------------------------------------
// 6. Webhook for security events (LumoAuth delivers only to public HTTPS)
// ---------------------------------------------------------------------------
const webhookUrl = process.env.BREAK_GLASS_WEBHOOK_URL || '';
let webhookSecret = process.env.BREAK_GLASS_WEBHOOK_SECRET || '';
if (isPublicHttpsUrl(webhookUrl)) {
  const { item: webhook, created } = await ensure('/admin/webhooks', (w) => w.url === webhookUrl, {
    url: webhookUrl,
    events: ['user.login', 'mfa.challenge.succeeded', 'mfa.challenge.failed', 'session.revoked'],
    isActive: true,
  });
  if (created) webhookSecret = webhook.secret;
  else if (!webhookSecret) {
    webhookSecret = (await call('POST', `/admin/webhooks/${webhook.id}/rotate-secret`)).data.secret;
  }
  console.log(`Webhook: ${webhookUrl} ${created ? 'created' : 'exists'}.`);
} else if (webhookUrl) {
  console.log('Webhook: skipped, because BREAK_GLASS_WEBHOOK_URL is not a public HTTPS address.');
} else {
  console.log('Webhook: skipped. Carepoint still signs and checks its own alerts.');
}

console.log(`
These steps are in the LumoAuth portal and are optional:
  SIEM log export     ${portalUrl('integrations/log-sinks')}
  SAML single sign-on ${portalUrl('integrations?section=saml-sso')}`);

printEnv({
  LUMOAUTH_URL: url,
  LUMOAUTH_ORG_ID: org,
  LUMOAUTH_CLIENT_ID: client.clientId,
  LUMOAUTH_CLIENT_SECRET: clientSecret,
  LUMOAUTH_SECRET: process.env.LUMOAUTH_SECRET || randomBytes(32).toString('hex'),
  PORTAL_KEY: process.env.PORTAL_KEY || randomBytes(32).toString('hex'),
  BREAK_GLASS_WEBHOOK_SECRET: webhookSecret || randomBytes(32).toString('hex'),
  ...peopleEnv,
});
if (createdUsers === 0 && !newPasswords) {
  console.log('\nFor new passwords, run: npm run seed -- --new-passwords');
}
console.log(`
Next: npm run dev, open ${appUrl}/roster as an administrator of ${org},
and select "Store attributes in LumoAuth". Without these values, LumoAuth denies every record.`);
