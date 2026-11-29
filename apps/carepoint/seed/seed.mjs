#!/usr/bin/env node
// Idempotent seed script for Carepoint (Northwind General Hospital).
// Creates every LumoAuth resource that the application uses:
//   1. ABAC attribute definitions (user, resource, and environment)
//   2. Three fictional clinicians and one fictional patient
//   3. ABAC policies (care-team access, break-glass emergency read, legal-hold deny)
//   4. Confidential OAuth client for the Clinical Portal + separate Patient Portal client
//   5. Required MFA policy (passkey, push, or TOTP with 5-minute step-up window)
//   6. Break-glass / MFA webhook (when BREAK_GLASS_WEBHOOK_URL is public HTTPS)
//   7. Optional initial ABAC user & record attributes (when LUMOAUTH_ADMIN_ACCESS_TOKEN is set)
//   8. SIEM log sink setup guidance pointing to the EU/US portal
//
// Run:
//   npm run seed
//
// Running this script twice creates no duplicates.

import { randomBytes } from 'node:crypto';
import {
  api,
  call,
  callWithBearer,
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

const appUrl = (process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '');
const demoPassword =
  process.env.DEMO_USER_PASSWORD || `Carepoint!${randomBytes(6).toString('hex')}`;
const rotateSecrets = process.env.ROTATE_SECRETS === '1';

console.log(`Seeding Carepoint in ${api}`);
if (!url.includes('eu.app.lumoauth.dev')) {
  console.log(
    `Note: LUMOAUTH_URL is ${url}. For EU GDPR data residency, use an EU organization at https://eu.app.lumoauth.dev.`,
  );
}

// ---------------------------------------------------------------------------
// 1. ABAC attribute definitions (slugs are unique per organization)
// ---------------------------------------------------------------------------
const attributeDefinitions = [
  {
    name: 'Clinical department',
    slug: 'department',
    attributeType: 'user',
    dataType: 'string',
    description: 'The hospital department that the clinician works in (for example cardiology or oncology).',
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
    name: 'Clinical clearance',
    slug: 'clearance',
    attributeType: 'user',
    dataType: 'string',
    description: 'Clinical clearance level such as attending or privacy_officer.',
    defaultValue: 'clinician',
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
    description: 'Verified network zone reported by the Records API (hospital, vpn, or external).',
    defaultValue: 'external',
  },
  {
    name: 'Break-glass active',
    slug: 'break_glass_active',
    attributeType: 'environment',
    dataType: 'boolean',
    description: 'True only when the Records API verified a fresh RFC 9470 MFA step-up and recorded an emergency reason.',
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
// 2. Three clinicians and one sample patient (fictional Northwind General Hospital)
// ---------------------------------------------------------------------------
const people = [
  {
    envKey: 'CLINICIAN_ELENA_USER_ID',
    email: 'elena.rossi@northwind-health.example.com',
    name: 'Dr. Elena Rossi',
    givenName: 'Elena',
    familyName: 'Rossi',
    attributes: {
      department: 'cardiology',
      care_team: 'cardiology-ward-a',
      on_shift: true,
      clearance: 'attending',
      break_glass_eligible: true,
    },
  },
  {
    envKey: 'CLINICIAN_MARCUS_USER_ID',
    email: 'marcus.cole@northwind-health.example.com',
    name: 'Dr. Marcus Cole',
    givenName: 'Marcus',
    familyName: 'Cole',
    attributes: {
      department: 'cardiology',
      care_team: 'cardiology-ward-a',
      on_shift: false,
      clearance: 'attending',
      break_glass_eligible: true,
    },
  },
  {
    envKey: 'PRIVACY_OFFICER_USER_ID',
    email: 'priya.nair@northwind-health.example.com',
    name: 'Priya Nair',
    givenName: 'Priya',
    familyName: 'Nair',
    attributes: {
      department: 'privacy',
      care_team: 'privacy-office',
      on_shift: true,
      clearance: 'privacy_officer',
      break_glass_eligible: false,
    },
  },
  {
    envKey: 'PATIENT_SOFIA_USER_ID',
    email: 'sofia.lindqvist@example.com',
    name: 'Sofia Lindqvist',
    givenName: 'Sofia',
    familyName: 'Lindqvist',
    attributes: {},
  },
];

const seededUsers = {};
let createdUsers = 0;
for (const person of people) {
  const { item, created } = await ensure(
    '/admin/users',
    (u) => u.email?.toLowerCase() === person.email.toLowerCase(),
    {
      email: person.email,
      name: person.name,
      givenName: person.givenName,
      familyName: person.familyName,
      password: demoPassword,
      emailVerified: true,
      metadata: { hospital: 'Northwind General Hospital', role: person.attributes.clearance || 'patient' },
    },
  );
  seededUsers[person.envKey] = { ...person, id: item.id };
  if (created) createdUsers++;
}
console.log(`Fictional hospital users: ${people.length} ready (${createdUsers} created).`);

// ---------------------------------------------------------------------------
// 3. ABAC policies (care-team access, break-glass emergency read, legal-hold deny)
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
      'Allows an eligible clinician to read any clinical record during an audited 1-hour break-glass override backed by fresh RFC 9470 MFA step-up.',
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
      'Blocks all routine and emergency access to patient records placed under regulatory legal hold (deny overrides allow).',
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
// 4. OAuth applications: Carepoint Clinical Portal & Carepoint Patient Portal
// ---------------------------------------------------------------------------
const portalClientName = 'Carepoint Clinical Portal';
const portalRedirectUris = [
  `${appUrl}/api/auth/callback`,
  `${appUrl}/api/auth/step-up/callback`,
];
const portalPostLogoutUris = [`${appUrl}/`];
const portalScopes = ['openid', 'profile', 'email', 'abac:read', 'abac:write'];

const existingClients = await list('/admin/clients');
let portalClient = existingClients.find((c) => c.name === portalClientName);
let portalClientSecret = process.env.LUMOAUTH_CLIENT_SECRET || '';

if (portalClient) {
  await call('PATCH', `/admin/clients/${portalClient.id}`, {
    redirectUris: portalRedirectUris,
    postLogoutRedirectUris: portalPostLogoutUris,
    scopes: portalScopes,
    grantTypes: ['authorization_code', 'refresh_token'],
    accessTokenFormat: 'jwt',
    requiresPkce: true,
  });
  if (rotateSecrets || !portalClientSecret) {
    const rotated = await call('POST', `/admin/clients/${portalClient.id}/rotate-secret`);
    portalClientSecret = rotated.data?.secret || '';
  }
  console.log(`OAuth client "${portalClientName}" updated (${portalClient.clientId}).`);
} else {
  const created = await call('POST', '/admin/clients', {
    name: portalClientName,
    redirectUris: portalRedirectUris,
    postLogoutRedirectUris: portalPostLogoutUris,
    scopes: portalScopes,
    grantTypes: ['authorization_code', 'refresh_token'],
    isConfidential: true,
    requiresPkce: true,
    accessTokenFormat: 'jwt',
  });
  portalClient = created.data;
  portalClientSecret = portalClient.secret || '';
  console.log(`OAuth client "${portalClientName}" created (${portalClient.clientId}).`);
}

// Separate application for patients reading their own record and filing privacy requests.
const patientClientName = 'Carepoint Patient Portal';
let patientClient = existingClients.find((c) => c.name === patientClientName);
if (!patientClient) {
  const created = await call('POST', '/admin/clients', {
    name: patientClientName,
    redirectUris: [`${appUrl}/api/auth/callback`],
    postLogoutRedirectUris: [`${appUrl}/`],
    scopes: ['openid', 'profile', 'email'],
    grantTypes: ['authorization_code', 'refresh_token'],
    isConfidential: false,
    requiresPkce: true,
    accessTokenFormat: 'jwt',
  });
  patientClient = created.data;
  console.log(`OAuth client "${patientClientName}" created (${patientClient.clientId}).`);
} else {
  console.log(`OAuth client "${patientClientName}" ready (${patientClient.clientId}).`);
}

// ---------------------------------------------------------------------------
// 5. Required MFA policy (tier 3+ second factor, 5-minute step-up window)
// ---------------------------------------------------------------------------
const mfaUpdate = await call('PUT', '/admin/policies/mfa', {
  requirement: 'required',
  allowed_factors: ['passkey', 'push', 'totp'],
  min_tier_login: 3,
  min_tier_step_up: 3,
  step_up_max_age_seconds: 300,
  email_otp_counts_as_mfa: false,
});
const mfaData = mfaUpdate.data ?? {};
console.log(
  `MFA policy: requirement=${mfaData.requirement || 'required'}, step_up_max_age=${mfaData.step_up_max_age_seconds || 300}s.`,
);

// ---------------------------------------------------------------------------
// 6. Break-glass and MFA webhook (when public HTTPS URL is provided)
// ---------------------------------------------------------------------------
const webhookEvents = [
  'mfa.challenge.succeeded',
  'mfa.challenge.failed',
  'user.login',
  'session.revoked',
  'threat.incident.opened',
];
const configuredWebhookUrl = process.env.BREAK_GLASS_WEBHOOK_URL || '';
let webhookSecret =
  process.env.BREAK_GLASS_WEBHOOK_SECRET || randomBytes(32).toString('hex');

if (isPublicHttpsUrl(configuredWebhookUrl)) {
  const { item: webhook, created } = await ensure(
    '/admin/webhooks',
    (w) => w.url === configuredWebhookUrl,
    {
      url: configuredWebhookUrl,
      events: webhookEvents,
      isActive: true,
    },
  );
  if (created && webhook.secret) {
    webhookSecret = webhook.secret;
  }
  console.log(
    `LumoAuth webhook ${created ? 'created' : 'ready'}: ${configuredWebhookUrl} (${webhookEvents.join(', ')}).`,
  );
} else {
  console.log(
    `LumoAuth webhook skipped (LumoAuth requires a public HTTPS URL; local break-glass notifications still post signed payloads to ${appUrl}/api/webhooks/break-glass).`,
  );
  console.log(
    `  To register LumoAuth outbound webhooks, expose /api/webhooks/break-glass over HTTPS (or run \`lumo tunnel\`), set BREAK_GLASS_WEBHOOK_URL, and run \`npm run seed\` again.`,
  );
  console.log(`  Portal webhooks page: ${portalUrl('integrations/webhooks')}`);
}

// ---------------------------------------------------------------------------
// 7. Optional initial ABAC attribute values (requires admin user Bearer token)
// ---------------------------------------------------------------------------
const adminAccessToken = process.env.LUMOAUTH_ADMIN_ACCESS_TOKEN || '';
const sampleRecords = [
  {
    id: 'pat-1001',
    attributes: {
      record_care_team: 'cardiology-ward-a',
      record_department: 'cardiology',
      legal_hold: false,
    },
  },
  {
    id: 'pat-1002',
    attributes: {
      record_care_team: 'cardiology-ward-a',
      record_department: 'cardiology',
      legal_hold: true,
    },
  },
  {
    id: 'pat-2001',
    attributes: {
      record_care_team: 'oncology-ward-b',
      record_department: 'oncology',
      legal_hold: false,
    },
  },
];

if (adminAccessToken) {
  for (const user of Object.values(seededUsers)) {
    for (const [slug, value] of Object.entries(user.attributes)) {
      await callWithBearer(
        'PUT',
        `/abac/users/${user.id}/attributes/${slug}`,
        adminAccessToken,
        { value },
      );
    }
  }
  for (const rec of sampleRecords) {
    for (const [slug, value] of Object.entries(rec.attributes)) {
      await callWithBearer(
        'PUT',
        `/abac/resources/patient_record/${rec.id}/attributes/${slug}`,
        adminAccessToken,
        { value },
      );
    }
  }
  console.log('Stored ABAC attributes on 3 clinicians and 3 sample patient records.');
} else {
  console.log(
    'Note: User and resource ABAC value routes require a signed-in administrator access token (scope `abac:write`), not an API key.',
  );
  console.log(
    '  Either set LUMOAUTH_ADMIN_ACCESS_TOKEN and re-run `npm run seed`, or click "Initialize clinical attributes" in the Carepoint portal after signing in as an administrator.',
  );
}

// ---------------------------------------------------------------------------
// 8. SIEM log destination & SAML SSO guidance (configured in the portal)
// ---------------------------------------------------------------------------
console.log('\nPortal steps that have no Admin API:');
console.log(
  `  - SIEM log export: start \`docker compose up collector\`, expose port 4318 over HTTPS, and add an OpenTelemetry (OTLP/HTTP) sink at ${portalUrl('integrations/log-sinks')}`,
);
console.log(
  `  - Hospital SAML SSO: connect your hospital SAML IdP at ${portalUrl('saml-idps')}`,
);
console.log(
  `  - GDPR Subject Requests: review patient Art. 15 / Art. 17 requests at ${portalUrl('gdpr/dsr')}`,
);

const sessionSecret = process.env.LUMOAUTH_SECRET || randomBytes(32).toString('hex');

printEnv({
  LUMOAUTH_URL: url,
  LUMOAUTH_ORG_ID: org,
  NEXT_PUBLIC_LUMOAUTH_DOMAIN: url,
  NEXT_PUBLIC_LUMOAUTH_ORG_ID: org,
  NEXT_PUBLIC_LUMOAUTH_CLIENT_ID: portalClient.clientId,
  LUMOAUTH_CLIENT_ID: portalClient.clientId,
  LUMOAUTH_CLIENT_SECRET: portalClientSecret,
  LUMOAUTH_SECRET: sessionSecret,
  PATIENT_PORTAL_CLIENT_ID: patientClient.clientId,
  CLINICIAN_ELENA_USER_ID: seededUsers.CLINICIAN_ELENA_USER_ID.id,
  CLINICIAN_MARCUS_USER_ID: seededUsers.CLINICIAN_MARCUS_USER_ID.id,
  PRIVACY_OFFICER_USER_ID: seededUsers.PRIVACY_OFFICER_USER_ID.id,
  PATIENT_SOFIA_USER_ID: seededUsers.PATIENT_SOFIA_USER_ID.id,
  BREAK_GLASS_WEBHOOK_SECRET: webhookSecret,
  ...(createdUsers > 0 && !process.env.DEMO_USER_PASSWORD
    ? { DEMO_USER_PASSWORD: demoPassword }
    : {}),
});
