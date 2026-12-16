#!/usr/bin/env node
// Idempotent seed script for Brightpay.
//
// Creates every LumoAuth resource required by Brightpay:
//   1. Custom payment scopes (`payments:read`, `payments:write`)
//   2. EC P-256 signing key pair for private_key_jwt + JAR request objects
//   3. FAPI 2.0 Advanced application (`Brightpay Web`) with PAR + DPoP + inline JWKS
//   4. CIBA Call-Centre confidential application (`Brightpay Call Centre`)
//   5. Fictional customer account (`maya.chen@example.com`)
//   6. Adaptive MFA policy (`risk_based`), auth settings, and DPoP nonce enforcement
//   7. Optional SIEM audit webhook (when SIEM_WEBHOOK_URL uses https://) and portal
//      instructions for the OTLP/HTTP SIEM log sink
//
// Usage:
//   npm run seed
//   node seed/seed.mjs --new-secret     # rotates the CIBA application client secret
//   node seed/seed.mjs --new-password   # sets a new password on the customer account

import { createHash, createPublicKey, generateKeyPairSync, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  ApiError,
  ROOT_DIR,
  call,
  ensure,
  ensureSettings,
  org,
  portalUrl,
  printEnv,
  requireAdminConfig,
  sameValue,
  url,
} from './admin.mjs';

requireAdminConfig();

const rotateCibaSecret = process.argv.includes('--new-secret');
const newPassword = process.argv.includes('--new-password');
const fapiRedirectUri = process.env.FAPI_REDIRECT_URI || 'http://localhost:8080/auth/callback';
const webOrigin = (process.env.WEB_ORIGIN || 'http://localhost:5173').replace(/\/+$/, '');
const customerEmail = (process.env.CUSTOMER_EMAIL || 'maya.chen@example.com').trim().toLowerCase();
const configuredPassword = (process.env.CUSTOMER_PASSWORD || '').trim();
const customerPassword = configuredPassword || `${randomBytes(15).toString('base64url')}#Aa1`;
const siemWebhookUrl = (process.env.SIEM_WEBHOOK_URL || '').trim();
const configuredKeyPath = process.env.FAPI_CLIENT_KEY_FILE || './.keys/brightpay-fapi.pem';
const keyFile = path.isAbsolute(configuredKeyPath)
  ? configuredKeyPath
  : path.resolve(ROOT_DIR, configuredKeyPath);

/**
 * Loads an existing EC P-256 private key PEM from disk, or generates a fresh
 * PKCS#8 key pair once with 0600 permissions so repeated runs reuse the same key.
 */
function ensureFapiSigningKey() {
  fs.mkdirSync(path.dirname(keyFile), { recursive: true });
  let createdKey = false;
  if (!fs.existsSync(keyFile)) {
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
    fs.writeFileSync(keyFile, pem, { mode: 0o600 });
    createdKey = true;
  }
  const pem = fs.readFileSync(keyFile, 'utf8');
  const { kty, crv, x, y } = createPublicKey(pem).export({ format: 'jwk' });
  if (kty !== 'EC' || crv !== 'P-256' || !x || !y) {
    throw new Error(`Expected an EC P-256 private key at ${keyFile}; found ${kty}/${crv}`);
  }
  // RFC 7638 JWK thumbprint (members sorted lexicographically).
  const kid = createHash('sha256')
    .update(JSON.stringify({ crv, kty, x, y }))
    .digest('base64url');
  const publicJwk = { kty, crv, x, y, kid, alg: 'ES256', use: 'sig' };
  return { createdKey, kid, jwks: { keys: [publicJwk] } };
}

console.log(`Seeding Brightpay into organization "${org}" at ${url}...\n`);

// 1. Custom payment scopes.
const scopes = [
  { name: 'payments:read', description: 'Read Brightpay account balances and payment history.' },
  { name: 'payments:write', description: 'Submit bill payments from a Brightpay customer account.' },
];
for (const scopeDef of scopes) {
  const { created } = await ensure('/admin/scopes', (s) => s.name === scopeDef.name, scopeDef);
  console.log(`  [${created ? 'created' : 'exists '}] scope ${scopeDef.name}`);
}

// 2. EC P-256 signing key pair for private_key_jwt and JAR request objects.
const { createdKey, kid, jwks } = ensureFapiSigningKey();
console.log(
  `  [${createdKey ? 'created' : 'exists '}] FAPI 2.0 ES256 key pair at ${path.relative(ROOT_DIR, keyFile)} (kid=${kid})`,
);

// 3. FAPI 2.0 Advanced application (`Brightpay Web`).
const fapiAppName = 'Brightpay Web';
const fapiPayload = {
  name: fapiAppName,
  isConfidential: true,
  tokenEndpointAuthMethod: 'private_key_jwt',
  fapiMode: 'fapi2_advanced',
  requirePar: true,
  dpopBoundAccessTokens: true,
  accessTokenFormat: 'jwt',
  jwks,
  grantTypes: ['authorization_code', 'refresh_token'],
  redirectUris: [fapiRedirectUri],
  // The second address continues a step-up that must repeat an old sign-in.
  postLogoutRedirectUris: [`${webOrigin}/`, fapiRedirectUri.replace('/auth/callback', '/auth/step-up')],
  allowedOrigins: [webOrigin],
  scopes: ['openid', 'profile', 'email', 'offline_access', 'payments:read', 'payments:write'],
};

let fapiClient;
try {
  const res = await ensure('/admin/clients', (c) => c.name === fapiAppName, fapiPayload);
  fapiClient = res.item;
  console.log(`  [${res.created ? 'created' : 'exists '}] FAPI 2.0 application "${fapiAppName}" (${fapiClient.clientId})`);

  // Bring an existing application back to the settings above. The list leaves them
  // out, so read the application itself.
  if (!res.created) {
    const { data: current } = await call('GET', `/admin/clients/${fapiClient.id}`);
    const { name, isConfidential, jwks: wantedJwks, ...settings } = fapiPayload;
    const changed = Object.fromEntries(
      Object.entries(settings).filter(([field, value]) => !sameValue(current[field], value)),
    );
    const currentKids = (current.jwks?.keys ?? []).map((key) => key.kid);
    if (!sameValue(currentKids, [kid])) changed.jwks = wantedJwks;
    if (Object.keys(changed).length > 0) {
      await call('PATCH', `/admin/clients/${fapiClient.id}`, changed);
      console.log(`  [updated] "${fapiAppName}": ${Object.keys(changed).join(', ')}`);
    }
  }
} catch (error) {
  if (error instanceof ApiError && (error.status === 402 || error.status === 403)) {
    console.error('\nFailed to enable FAPI 2.0 Advanced on "Brightpay Web":');
    console.error(`  ${error.message}`);
    console.error('Check that your plan includes the FAPI 2.0 profile in the plans matrix:');
    console.error('  https://docs.lumoauth.dev/pricing-matrix');
    process.exit(1);
  }
  throw error;
}

// 4. CIBA Call-Centre confidential application (`Brightpay Call Centre`).
const cibaAppName = 'Brightpay Call Centre';
let cibaClient;
let cibaSecret = '';
try {
  const res = await ensure('/admin/clients', (c) => c.name === cibaAppName, {
    name: cibaAppName,
    isConfidential: true,
    tokenEndpointAuthMethod: 'client_secret_basic',
    cibaEnabled: true,
    accessTokenFormat: 'jwt',
    grantTypes: ['urn:openid:params:grant-type:ciba'],
    scopes: ['openid', 'profile', 'email', 'payments:write'],
  });
  cibaClient = res.item;
  if (res.created) {
    cibaSecret = cibaClient.secret || cibaClient.clientSecret || '';
  } else if (rotateCibaSecret) {
    const rotated = await call('POST', `/admin/clients/${cibaClient.id}/rotate-secret`);
    cibaSecret = rotated?.data?.secret || rotated?.secret || '';
  }
  if (cibaSecret && !res.created) console.log('  [updated] new client secret for the CIBA application');
  console.log(
    `  [${res.created ? 'created' : 'exists '}] CIBA application "${cibaAppName}" (${cibaClient.clientId})`,
  );
} catch (error) {
  if (error instanceof ApiError && (error.status === 402 || error.status === 403)) {
    console.error('\nFailed to enable CIBA on "Brightpay Call Centre":');
    console.error(`  ${error.message}`);
    console.error('Check that your plan includes backchannel authentication (CIBA):');
    console.error('  https://docs.lumoauth.dev/pricing-matrix');
    process.exit(1);
  }
  throw error;
}

// 5. Demo customer account (fictional).
const customerRes = await ensure(
  '/admin/users',
  (u) => (u.email || '').toLowerCase() === customerEmail.toLowerCase(),
  {
    email: customerEmail,
    emailVerified: true,
    givenName: 'Maya',
    familyName: 'Chen',
    name: 'Maya Chen',
    isActive: true,
    password: customerPassword,
  },
);
console.log(`  [${customerRes.created ? 'created' : 'exists '}] customer user ${customerEmail}`);
let shownPassword = customerRes.created ? customerPassword : '';
if (!customerRes.created && newPassword) {
  await call('PUT', `/admin/users/${customerRes.item.id}/password`, { password: customerPassword });
  shownPassword = customerPassword;
  console.log(`  [updated] new password for ${customerEmail}`);
}

// 6. Adaptive MFA policy, risk fallback, and DPoP nonce security settings.
const { data: mfaPolicy } = await call('GET', '/admin/policies/mfa');
const mfaChanged = await ensureSettings('PUT', '/admin/policies/mfa', mfaPolicy, {
  requirement: 'risk_based',
  allowed_factors: ['passkey', 'push', 'totp'],
  min_tier_login: 4,
  min_tier_step_up: 3,
  step_up_max_age_seconds: 300,
  required_factor_count: 1,
});
console.log(
  `  [${mfaChanged ? 'updated' : 'exists '}] Adaptive MFA policy (requirement=risk_based, min_tier_step_up=3, max_age=300s)`,
);

const { data: settings } = await call('GET', '/admin/settings');
const authChanged = await ensureSettings('PATCH', '/admin/settings/auth', settings?.authentication, {
  no_mfa_action: 'email',
  push_app_name: 'Brightpay',
});
console.log(
  `  [${authChanged ? 'updated' : 'exists '}] Auth settings (no_mfa_action=email, push_app_name=Brightpay)`,
);

const securityChanged = await ensureSettings(
  'PATCH',
  '/admin/settings/security',
  settings?.general?.security,
  { dpop_require_nonce: true },
);
console.log(`  [${securityChanged ? 'updated' : 'exists '}] Security settings (dpop_require_nonce=true)`);

// 7. Audit logs verification + optional SIEM webhook + portal SIEM log sink instructions.
try {
  await call('GET', '/admin/audit-logs?limit=1');
  console.log('  [checked] Audit log API reachable at /admin/audit-logs');
} catch (error) {
  console.log(`  [warning] Could not read /admin/audit-logs (${error.message}); check admin:audit-logs:read scope`);
}

if (siemWebhookUrl.startsWith('https://')) {
  const hookRes = await ensure(
    '/admin/webhooks',
    (w) => w.url === siemWebhookUrl,
    {
      url: siemWebhookUrl,
      type: 'custom',
      isActive: true,
      events: [
        'user.login',
        'user.login_failed',
        'user.mfa_enabled',
        'token.revoked',
        'session.revoked',
        'client.updated',
      ],
    },
  );
  console.log(`  [${hookRes.created ? 'created' : 'exists '}] SIEM audit webhook -> ${siemWebhookUrl}`);
} else {
  console.log('  [info   ] SIEM log sinks are managed in the portal (no Admin API).');
  console.log(`            Open ${portalUrl('integrations/log-sinks')} and add an OpenTelemetry (OTLP/HTTP) sink`);
  console.log('            pointing at your public HTTPS proxy in front of otel-collector (:4318).');
}

printEnv({
  LUMOAUTH_URL: url,
  LUMOAUTH_ORG_ID: org,
  FAPI_CLIENT_ID: fapiClient.clientId,
  FAPI_CLIENT_KEY_ID: kid,
  FAPI_CLIENT_KEY_FILE: configuredKeyPath,
  FAPI_REDIRECT_URI: fapiRedirectUri,
  CIBA_CLIENT_ID: cibaClient.clientId,
  ...(cibaSecret ? { CIBA_CLIENT_SECRET: cibaSecret } : {}),
  CUSTOMER_EMAIL: customerEmail,
});

if (shownPassword) {
  console.log(`\nSign in to Brightpay as ${customerEmail}`);
  console.log(
    configuredPassword ? 'with the password from CUSTOMER_PASSWORD.' : `with this password (shown once): ${shownPassword}`,
  );
}
if (!cibaSecret) {
  console.log('# CIBA_CLIENT_SECRET is shown only on creation. Run `node seed/seed.mjs --new-secret` to rotate it.');
}
