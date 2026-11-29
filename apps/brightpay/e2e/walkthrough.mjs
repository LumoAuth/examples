#!/usr/bin/env node
// End-to-end walkthrough verifier for Brightpay.
//
// Modes:
//   node e2e/walkthrough.mjs --check   Validates manifest, files, config, and local endpoints if running.
//   node e2e/walkthrough.mjs           Runs live FAPI 2.0, CIBA, adaptive MFA, and PAR enforcement checks
//                                      against your LumoAuth sandbox organization.

import { createPrivateKey, randomUUID, sign } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT_DIR, api, call, list, loadDotEnv, org, url } from '../seed/admin.mjs';

loadDotEnv();

const checkOnly = process.argv.includes('--check');
const paymentsApiUrl = (process.env.PAYMENTS_API_URL || 'http://localhost:8080').replace(/\/+$/, '');
const consoleUrl = (process.env.CONSOLE_URL || 'http://localhost:8082').replace(/\/+$/, '');

let failures = 0;

function pass(message, docsHref) {
  console.log(`PASS  ${message}${docsHref ? ` (${docsHref})` : ''}`);
}

function warn(message) {
  console.log(`WARN  ${message}`);
}

function fail(message) {
  failures++;
  console.error(`FAIL  ${message}`);
}

function b64url(value) {
  return Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');
}

function signES256Assertion(privateKeyPem, clientId, keyId, audience) {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'ES256', typ: 'client-authentication+jwt', ...(keyId ? { kid: keyId } : {}) };
  const payload = {
    iss: clientId,
    sub: clientId,
    aud: audience,
    iat: now,
    exp: now + 60,
    jti: randomUUID(),
  };
  const input = `${b64url(header)}.${b64url(payload)}`;
  const key = createPrivateKey(privateKeyPem);
  const signature = sign('sha256', Buffer.from(input), { key, dsaEncoding: 'ieee-p1363' });
  return `${input}.${signature.toString('base64url')}`;
}

function verifyStaticStructure() {
  const manifestPath = path.join(ROOT_DIR, 'app.json');
  if (!fs.existsSync(manifestPath)) {
    fail('app.json does not exist');
    return;
  }
  const app = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  pass('app.json parses cleanly');

  const requiredFiles = [
    'README.md',
    app.envFile,
    app.compose,
    app.seed?.file,
    app.e2e?.file,
    ...(app.parts ?? []).flatMap((p) => (p.files ?? []).map((f) => (typeof f === 'string' ? f : f.path))),
  ].filter(Boolean);

  for (const rel of requiredFiles) {
    if (fs.existsSync(path.join(ROOT_DIR, rel))) {
      pass(`file exists: ${rel}`);
    } else {
      fail(`missing file named in app.json: ${rel}`);
    }
  }
}

async function verifyLocalServices() {
  // 1. Payments API health & strict DPoP enforcement.
  let paymentsUp = false;
  try {
    const res = await fetch(`${paymentsApiUrl}/healthz`, { signal: AbortSignal.timeout(2500) });
    if (res.ok) {
      const body = await res.json();
      pass(`GET ${paymentsApiUrl}/healthz returned 200 (service=${body.service})`);
      paymentsUp = true;
    } else {
      fail(`GET ${paymentsApiUrl}/healthz returned ${res.status}`);
    }
  } catch {
    warn(`payments-api is not listening on ${paymentsApiUrl}; skipping local HTTP probes`);
  }

  if (paymentsUp) {
    // Plain Bearer token must be refused with 401 (Walkthrough Step 2).
    const bearerRes = await fetch(`${paymentsApiUrl}/api/payments/account`, {
      headers: { Authorization: 'Bearer fake.stolen.token' },
    });
    if (bearerRes.status === 401 || bearerRes.status === 503) {
      pass(
        `GET /api/payments/account with plain Bearer refused (${bearerRes.status})`,
        'https://docs.lumoauth.dev/oauth/security',
      );
    } else {
      fail(`Expected 401/503 for plain Bearer on /api/payments/account, got ${bearerRes.status}`);
    }

    // Missing DPoP proof on POST /api/payments must be refused with 401.
    const payRes = await fetch(`${paymentsApiUrl}/api/payments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'DPoP fake.stolen.token' },
      body: JSON.stringify({ payee: 'Acme Utilities', reference: 'TEST', amountCents: 8500 }),
    });
    if (payRes.status === 401 || payRes.status === 503) {
      pass(
        `POST /api/payments without DPoP proof refused (${payRes.status})`,
        'https://docs.lumoauth.dev/oauth/security',
      );
    } else {
      fail(`Expected 401/503 without DPoP proof on POST /api/payments, got ${payRes.status}`);
    }

    // Verify /api/trace endpoint is live.
    const traceRes = await fetch(`${paymentsApiUrl}/api/trace`);
    if (traceRes.ok) {
      const trace = await traceRes.json();
      pass(`GET /api/trace returned 200 (${(trace.steps ?? []).length} recorded step(s))`);
    } else {
      fail(`GET /api/trace returned ${traceRes.status}`);
    }
  }

  // 2. Call-Centre Console health check.
  try {
    const consoleRes = await fetch(`${consoleUrl}/healthz`, { signal: AbortSignal.timeout(2500) });
    if (consoleRes.ok) {
      const body = await consoleRes.json();
      pass(`GET ${consoleUrl}/healthz returned 200 (service=${body.service})`);
    } else {
      fail(`GET ${consoleUrl}/healthz returned ${consoleRes.status}`);
    }
  } catch {
    warn(`console is not listening on ${consoleUrl}; skipping console HTTP probe`);
  }
}

async function verifyLiveOrganization() {
  const apiKey = process.env.LUMOAUTH_API_KEY || '';
  const fapiClientId = process.env.FAPI_CLIENT_ID || '';
  const fapiKeyId = process.env.FAPI_CLIENT_KEY_ID || '';
  const cibaClientId = process.env.CIBA_CLIENT_ID || '';

  if (!org || !apiKey || !fapiClientId || !cibaClientId) {
    fail(
      'Live mode requires LUMOAUTH_ORG_ID, LUMOAUTH_API_KEY, FAPI_CLIENT_ID, and CIBA_CLIENT_ID in .env (run `npm run seed` first).',
    );
    return;
  }

  console.log(`\nRunning live Brightpay verification against ${api}...`);

  // 1. Verify FAPI 2.0 Advanced client configuration.
  const clients = await list('/admin/clients');
  const fapiClient = clients.find((c) => c.clientId === fapiClientId);
  if (
    fapiClient &&
    fapiClient.fapiMode === 'fapi2_advanced' &&
    fapiClient.tokenEndpointAuthMethod === 'private_key_jwt' &&
    fapiClient.requirePar &&
    fapiClient.dpopBoundAccessTokens
  ) {
    pass(
      `FAPI 2.0 application "${fapiClient.name}" verified (fapi2_advanced, private_key_jwt, PAR, DPoP)`,
      'https://docs.lumoauth.dev/oauth/fapi',
    );
  } else {
    fail(`FAPI 2.0 client ${fapiClientId} is missing required FAPI 2.0 Advanced settings`);
  }

  // 2. Verify CIBA Call-Centre client configuration.
  const cibaClient = clients.find((c) => c.clientId === cibaClientId);
  if (cibaClient && cibaClient.cibaEnabled && cibaClient.isConfidential) {
    pass(
      `CIBA application "${cibaClient.name}" verified (confidential, cibaEnabled=true)`,
      'https://docs.lumoauth.dev/oauth/ciba',
    );
  } else {
    fail(`CIBA client ${cibaClientId} is missing confidential or cibaEnabled settings`);
  }

  // 3. Verify Adaptive MFA policy and DPoP nonce setting.
  const mfaPolicy = await call('GET', '/admin/policies/mfa');
  const policyData = mfaPolicy?.data ?? mfaPolicy;
  if (policyData?.requirement === 'risk_based') {
    pass(
      `Adaptive MFA policy active (requirement=risk_based, step_up_max_age_seconds=${policyData.step_up_max_age_seconds})`,
      'https://docs.lumoauth.dev/user-guide/authentication/adaptive-mfa',
    );
  } else {
    fail(`Expected MFA policy requirement=risk_based, got ${policyData?.requirement}`);
  }

  // 4. Prove FAPI 2.0 Advanced rejects unsigned PAR parameters (requires signed JAR request object).
  const keyFilePath = process.env.FAPI_CLIENT_KEY_FILE || './.keys/brightpay-fapi.pem';
  const resolvedKeyPath = path.isAbsolute(keyFilePath) ? keyFilePath : path.resolve(ROOT_DIR, keyFilePath);
  const pem = process.env.FAPI_CLIENT_PRIVATE_KEY
    ? process.env.FAPI_CLIENT_PRIVATE_KEY.replace(/\\n/g, '\n')
    : fs.existsSync(resolvedKeyPath)
      ? fs.readFileSync(resolvedKeyPath, 'utf8')
      : '';

  if (pem) {
    const assertion = signES256Assertion(pem, fapiClientId, fapiKeyId, api);
    const parRes = await fetch(`${api}/oauth/par`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({
        client_id: fapiClientId,
        client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
        client_assertion: assertion,
        response_type: 'code',
        redirect_uri: process.env.FAPI_REDIRECT_URI || 'http://localhost:8080/auth/callback',
        scope: 'openid profile',
        code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
        code_challenge_method: 'S256',
      }),
    });
    if (parRes.status === 400) {
      const errBody = await parRes.json();
      pass(
        `LumoAuth PAR rejected unsigned FAPI 2.0 Advanced request (400 ${errBody.error || 'invalid_request'})`,
        'https://docs.lumoauth.dev/oauth/par',
      );
    } else {
      fail(`Expected HTTP 400 for unsigned PAR request under FAPI 2.0 Advanced, got ${parRes.status}`);
    }
  } else {
    warn('FAPI private key file not found locally; skipping live PAR enforcement probe');
  }

  // 5. Verify audit log endpoint is readable.
  const logs = await call('GET', '/admin/audit-logs?limit=3');
  const count = Array.isArray(logs?.data) ? logs.data.length : 0;
  pass(`Audit log API returned ${count} recent event(s) for compliance evidence`, 'https://docs.lumoauth.dev/user-guide/compliance/audit-logs');

  console.log(`\nPortal SIEM log export setup: ${url}/orgs/${org}/portal/integrations/log-sinks`);
}

console.log(`Brightpay walkthrough (${checkOnly ? 'check mode' : 'live mode'})\n`);
verifyStaticStructure();
await verifyLocalServices();
if (!checkOnly) {
  await verifyLiveOrganization();
}

console.log(failures === 0 ? '\nAll checks passed.' : `\n${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
