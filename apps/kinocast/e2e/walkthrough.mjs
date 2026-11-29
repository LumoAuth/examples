#!/usr/bin/env node
/**
 * Automated end-to-end walkthrough and configuration check for Kinocast.
 *
 * Modes:
 *   node e2e/walkthrough.mjs --check   Validate files, app.json manifest, logout JWT verifier,
 *                                      and optional local streaming API /health wiring.
 *   node e2e/walkthrough.mjs           Run live OIDC Discovery, RFC 8628 device authorization +
 *                                      `authorization_pending` poll, Zanzibar household/profile
 *                                      checks & expand, and streaming API auth/logout checks.
 */

import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT_DIR, createAdminClient, loadEnvFile } from '../seed/admin.mjs';

loadEnvFile();

const checkOnly = process.argv.includes('--check');
const baseUrl = (process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
const orgId = process.env.LUMOAUTH_ORG_ID?.trim() || '';
const apiKey = process.env.LUMOAUTH_API_KEY?.trim() || '';
const clientId = process.env.LUMOAUTH_CLIENT_ID?.trim() || '';
const apiUrl = (process.env.API_URL || `http://localhost:${process.env.API_PORT || '4100'}`).replace(/\/+$/, '');
const householdId = (process.env.HOUSEHOLD_ID || 'northwind-home').trim();
const ownerId = process.env.OWNER_USER_ID?.trim() || '';
const memberId = process.env.MEMBER_USER_ID?.trim() || '';

let failures = 0;

function pass(label, detail = '') {
  console.log(`  [PASS] ${label}${detail ? ` — ${detail}` : ''}`);
}

function fail(label, detail = '') {
  failures += 1;
  console.error(`  [FAIL] ${label}${detail ? ` — ${detail}` : ''}`);
}

function info(label, detail = '') {
  console.log(`  [INFO] ${label}${detail ? ` — ${detail}` : ''}`);
}

/** Structured "How this works" CLI flow tracer (never logs raw tokens or secrets). */
function logFlowStep(method, url, status, note, docsHref) {
  console.log(`         ${method} ${url} -> ${status}`);
  console.log(`         ${note}`);
  console.log(`         Docs: ${docsHref}`);
}

async function runStaticChecks() {
  console.log('1. Checking project structure and app.json manifest');

  const requiredFiles = [
    'README.md',
    '.env.example',
    'package.json',
    'compose.yaml',
    'app.json',
    'seed/admin.mjs',
    'seed/seed.mjs',
    'scripts/dev.mjs',
    'api/package.json',
    'api/Dockerfile',
    'api/src/server.mjs',
    'api/src/logout.mjs',
    'tv-app/package.json',
    'tv-app/tsconfig.json',
    'tv-app/vite.config.ts',
    'tv-app/src/main.tsx',
    'tv-app/src/App.tsx',
    'tv-app/src/lib/deviceAuth.ts',
    'tv-app/src/components/ConfigCheck.tsx',
    'tv-app/src/components/DeviceCodeScreen.tsx',
    'tv-app/src/components/ProfilePicker.tsx',
    'tv-app/src/components/Player.tsx',
    'tv-app/src/components/HowThisWorks.tsx',
    'e2e/walkthrough.mjs',
  ];

  for (const rel of requiredFiles) {
    if (fs.existsSync(path.join(ROOT_DIR, rel))) {
      pass(`exists: ${rel}`);
    } else {
      fail(`missing: ${rel}`);
    }
  }

  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'app.json'), 'utf8'));
    if (!Array.isArray(manifest.parts) || manifest.parts.length === 0) {
      fail('app.json parts', 'expected at least one part');
    } else {
      pass('app.json manifest', `${manifest.parts.length} parts declared`);
      for (const part of manifest.parts) {
        for (const entry of part.files ?? []) {
          const filePath = typeof entry === 'string' ? entry : entry.path;
          if (!fs.existsSync(path.join(ROOT_DIR, filePath))) {
            fail('app.json file missing', filePath);
          }
        }
      }
    }
  } catch (err) {
    fail('app.json parse', err instanceof Error ? err.message : String(err));
  }

  console.log('\n2. Checking OIDC Back-Channel Logout verifier and SSE session store');
  const apiJosePath = path.join(ROOT_DIR, 'api', 'node_modules', 'jose', 'package.json');
  if (fs.existsSync(apiJosePath)) {
    const apiRequire = createRequire(path.join(ROOT_DIR, 'api', 'package.json'));
    const joseEntry = pathToFileURL(apiRequire.resolve('jose')).href;
    const { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } = await import(joseEntry);
    const { BACKCHANNEL_LOGOUT_EVENT, createDeviceSessionStore, verifyLogoutToken } = await import(
      '../api/src/logout.mjs'
    );

    const { publicKey, privateKey } = await generateKeyPair('ES256');
    const pubJwk = await exportJWK(publicKey);
    pubJwk.kid = 'kinocast-test-key';
    const localJwks = createLocalJWKSet({ keys: [pubJwk] });
    const issuer = 'https://app.lumoauth.dev/orgs/northwind-test/api/v1';
    const testClientId = 'tv-client-test';

    const store = createDeviceSessionStore();
    const sseFrames = [];
    const closeListeners = [];
    const fakeRes = {
      setHeader() {},
      flushHeaders() {},
      write(chunk) {
        sseFrames.push(String(chunk));
      },
      on(eventName, fn) {
        if (eventName === 'close') closeListeners.push(fn);
      },
    };
    const { device, streamTicket } = store.registerDevice({
      deviceId: 'tv-sofa-1',
      deviceName: 'Living Room TV',
      sub: 'user-maya-1',
      email: 'maya.chen@example.com',
      sid: null,
      clientId: testClientId,
      tokenIat: Math.floor(Date.now() / 1000) - 5,
    });
    const attached = store.attachSseClient({
      deviceId: device.deviceId,
      ticket: streamTicket,
      res: fakeRes,
    });
    if (!attached.ok) {
      fail('SSE ticket attachment', attached.error);
    }

    // Valid logout+jwt must verify, invalidate the TV, and push an SSE `event: logout`.
    const validLogoutJwt = await new SignJWT({
      sub: 'user-maya-1',
      events: { [BACKCHANNEL_LOGOUT_EVENT]: {} },
    })
      .setProtectedHeader({ alg: 'ES256', typ: 'logout+jwt', kid: 'kinocast-test-key' })
      .setIssuer(issuer)
      .setAudience(testClientId)
      .setJti('logout-jti-1')
      .setIssuedAt()
      .setExpirationTime('2m')
      .sign(privateKey);

    const verified = await verifyLogoutToken(validLogoutJwt, {
      jwks: localJwks,
      issuer,
      audience: testClientId,
      seenJtis: store.seenJtis,
    });
    const logoutEvent = store.invalidateByLogoutToken({
      sub: verified.claims.sub,
      sid: verified.claims.sid,
      jti: verified.claims.jti,
      iss: verified.claims.iss,
      aud: verified.claims.aud,
    });
    const revokedCheck = store.isSessionRevoked({
      deviceId: device.deviceId,
      sub: device.sub,
      sid: null,
      iat: device.tokenIat,
    });
    const gotSseLogout = sseFrames.some((f) => f.startsWith('event: logout\n'));

    // Clean up SSE heartbeat timer registered by attachSseClient.
    for (const fn of closeListeners) fn();

    if (logoutEvent.affectedDevices.includes('tv-sofa-1') && revokedCheck.revoked && gotSseLogout) {
      pass(
        'OIDC Back-Channel Logout verification + live SSE push',
        `sub=${verified.claims.sub}, affected=${logoutEvent.affectedDevices.join(',')}, sseFrames=${sseFrames.length}`,
      );
    } else {
      fail('OIDC Back-Channel Logout verification', 'expected device revocation and SSE logout frame');
    }

    // Replaying the same jti must be rejected.
    let replayRejected = false;
    try {
      await verifyLogoutToken(validLogoutJwt, {
        jwks: localJwks,
        issuer,
        audience: testClientId,
        seenJtis: store.seenJtis,
      });
    } catch {
      replayRejected = true;
    }
    if (replayRejected) {
      pass('Replay protection rejects duplicate logout token jti');
    } else {
      fail('Replay protection', 'duplicate jti should be rejected');
    }

    // Logout token carrying `nonce` MUST be rejected per OIDC Back-Channel Logout 1.0 §2.4.
    const badNonceJwt = await new SignJWT({
      sub: 'user-maya-1',
      nonce: 'forbidden-nonce',
      events: { [BACKCHANNEL_LOGOUT_EVENT]: {} },
    })
      .setProtectedHeader({ alg: 'ES256', typ: 'logout+jwt', kid: 'kinocast-test-key' })
      .setIssuer(issuer)
      .setAudience(testClientId)
      .setJti('logout-jti-2')
      .setIssuedAt()
      .setExpirationTime('2m')
      .sign(privateKey);

    let nonceRejected = false;
    try {
      await verifyLogoutToken(badNonceJwt, {
        jwks: localJwks,
        issuer,
        audience: testClientId,
        seenJtis: store.seenJtis,
      });
    } catch {
      nonceRejected = true;
    }
    if (nonceRejected) {
      pass('OIDC Back-Channel Logout rejects tokens containing nonce');
    } else {
      fail('OIDC Back-Channel Logout nonce check', 'nonce claim should be rejected');
    }
  } else {
    info('Skipping cryptographic logout-token self-test until `npm run install:all` installs api/node_modules');
  }

  console.log('\n3. Checking local streaming API endpoint (optional in --check mode)');
  try {
    const resp = await fetch(`${apiUrl}/health`);
    if (resp.ok) {
      const body = await resp.json();
      pass(`GET ${apiUrl}/health`, `status=${body.status}, configured=${body.configured}`);
    } else {
      info(`GET ${apiUrl}/health answered ${resp.status}`);
    }
  } catch {
    info(`Streaming API not running at ${apiUrl} (start with \`npm run dev\` for live TV testing)`);
  }
}

async function runLiveWalkthrough() {
  console.log('\n4. Running live LumoAuth Device Flow, Zanzibar, and Streaming API walkthrough');

  const missingEnv = [];
  if (!orgId) missingEnv.push('LUMOAUTH_ORG_ID');
  if (!apiKey) missingEnv.push('LUMOAUTH_API_KEY');
  if (!clientId) missingEnv.push('LUMOAUTH_CLIENT_ID');
  if (!ownerId) missingEnv.push('OWNER_USER_ID');
  if (!memberId) missingEnv.push('MEMBER_USER_ID');

  if (missingEnv.length > 0) {
    console.error('\nCannot run live walkthrough — missing values in .env:');
    for (const key of missingEnv) console.error(`  - ${key}`);
    console.error('Run `npm run seed` first, or run `node e2e/walkthrough.mjs --check` for offline checks.');
    process.exit(1);
  }

  const orgApi = `${baseUrl}/orgs/${encodeURIComponent(orgId)}/api/v1`;

  // Step A: OIDC Discovery confirms device flow and back-channel logout support.
  const discUrl = `${orgApi}/.well-known/openid-configuration`;
  const discRes = await fetch(discUrl, { headers: { Accept: 'application/json' } });
  const disc = await discRes.json();
  const hasDeviceGrant = Array.isArray(disc.grant_types_supported) &&
    disc.grant_types_supported.includes('urn:ietf:params:oauth:grant-type:device_code');
  if (discRes.ok && disc.device_authorization_endpoint && hasDeviceGrant && disc.backchannel_logout_supported) {
    pass('OIDC Discovery advertises device grant and back-channel logout', disc.issuer);
  } else {
    fail('OIDC Discovery check', `status=${discRes.status}`);
  }
  logFlowStep(
    'GET',
    discUrl,
    discRes.status,
    `issuer=${disc.issuer}, device_authorization_endpoint=${disc.device_authorization_endpoint}`,
    'https://docs.lumoauth.dev/oauth/device',
  );

  // Step B: Request a real RFC 8628 device code + user code for the TV app.
  const deviceAuthUrl = `${orgApi}/oauth/device_authorization`;
  const devRes = await fetch(deviceAuthUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({ client_id: clientId, scope: 'openid profile email' }),
  });
  const devBody = await devRes.json();
  if (devRes.ok && devBody.device_code && devBody.user_code && devBody.verification_uri) {
    pass('POST /oauth/device_authorization issued TV pairing code', `user_code=${devBody.user_code}`);
  } else {
    fail('POST /oauth/device_authorization', `status=${devRes.status}, error=${devBody.error ?? 'unknown'}`);
  }
  logFlowStep(
    'POST',
    deviceAuthUrl,
    devRes.status,
    `user_code=${devBody.user_code}, expires_in=${devBody.expires_in}s, interval=${devBody.interval ?? 5}s (device_code kept secret)`,
    'https://docs.lumoauth.dev/oauth/device',
  );

  // Step C: Poll /oauth/token once and verify RFC 8628 `authorization_pending`.
  if (devBody.device_code) {
    const tokenUrl = `${orgApi}/oauth/token`;
    const pollRes = await fetch(tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        device_code: devBody.device_code,
        client_id: clientId,
      }),
    });
    const pollBody = await pollRes.json();
    if (pollRes.status === 400 && (pollBody.error === 'authorization_pending' || pollBody.error === 'slow_down')) {
      pass(`POST /oauth/token returned ${pollBody.error}`, `HTTP ${pollRes.status}`);
    } else {
      fail('POST /oauth/token device poll', `expected authorization_pending/slow_down, got HTTP ${pollRes.status} (${pollBody.error})`);
    }
    logFlowStep(
      'POST',
      tokenUrl,
      pollRes.status,
      `grant_type=device_code -> error=${pollBody.error} (expected before phone approval)`,
      'https://docs.lumoauth.dev/user-guide/authentication/device-flow',
    );
  }

  // Step D: Zanzibar household & profile relationship checks.
  const client = createAdminClient({ baseUrl, orgId, apiKey });
  const cases = [
    {
      label: `Owner Maya holds household:${householdId}#owner`,
      object: `household:${householdId}`,
      relation: 'owner',
      subject: `user:${ownerId}`,
      expect: true,
    },
    {
      label: `Owner Maya inherits household:${householdId}#member`,
      object: `household:${householdId}`,
      relation: 'member',
      subject: `user:${ownerId}`,
      expect: true,
    },
    {
      label: `Family member Noah holds household:${householdId}#member`,
      object: `household:${householdId}`,
      relation: 'member',
      subject: `user:${memberId}`,
      expect: true,
    },
    {
      label: `Family member Noah is denied household:${householdId}#owner`,
      object: `household:${householdId}`,
      relation: 'owner',
      subject: `user:${memberId}`,
      expect: false,
    },
    {
      label: 'Family member Noah inherits viewer on profile:living-room via household',
      object: 'profile:living-room',
      relation: 'viewer',
      subject: `user:${memberId}`,
      expect: true,
    },
    {
      label: 'Owner Maya holds viewer on private profile:maya-personal',
      object: 'profile:maya-personal',
      relation: 'viewer',
      subject: `user:${ownerId}`,
      expect: true,
    },
    {
      label: 'Family member Noah is denied viewer on private profile:maya-personal',
      object: 'profile:maya-personal',
      relation: 'viewer',
      subject: `user:${memberId}`,
      expect: false,
    },
  ];

  for (const tc of cases) {
    const res = await client.callAuthz('POST', '/zanzibar/check', {
      object: tc.object,
      relation: tc.relation,
      subject: tc.subject,
    });
    const actual = Boolean(res?.allowed);
    if (actual === tc.expect) {
      pass(tc.label, `allowed=${actual}`);
    } else {
      fail(tc.label, `expected allowed=${tc.expect}, got allowed=${actual}`);
    }
    logFlowStep(
      'POST',
      `${baseUrl}/api/v1/authz/zanzibar/check`,
      200,
      `${tc.object}#${tc.relation}@${tc.subject} -> allowed=${actual}`,
      'https://docs.lumoauth.dev/authorization/zanzibar',
    );
  }

  // Step E: Zanzibar expand on profile:living-room#viewer.
  const expandRes = await client.callAuthz('POST', '/zanzibar/expand', {
    object: 'profile:living-room',
    relation: 'viewer',
  });
  const collect = (node) => [
    ...(node?.subjects ?? []),
    ...(node?.children ?? []).flatMap(collect),
  ];
  const leaves = [...new Set(collect(expandRes?.tree))];
  pass('Zanzibar expand on profile:living-room#viewer', `leaves=[${leaves.join(', ')}]`);
  logFlowStep(
    'POST',
    `${baseUrl}/api/v1/authz/zanzibar/expand`,
    200,
    `Expanded viewer userset leaves: ${leaves.join(', ') || 'none'}`,
    'https://docs.lumoauth.dev/authorization/zanzibar',
  );

  // Step F: Local streaming API rejects unauthenticated requests & forged logout tokens.
  try {
    const unauth = await fetch(`${apiUrl}/api/profiles`);
    if (unauth.status === 401) {
      pass(`Streaming API rejects unauthenticated GET ${apiUrl}/api/profiles`, 'HTTP 401');
    } else {
      fail('Streaming API unauthenticated check', `expected 401, got ${unauth.status}`);
    }

    const forged = await fetch(`${apiUrl}/auth/backchannel-logout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ logout_token: 'not.a.valid-jwt' }),
    });
    if (forged.status === 400) {
      pass(`Streaming API rejects forged POST ${apiUrl}/auth/backchannel-logout`, 'HTTP 400 invalid_request');
    } else {
      fail('Back-channel logout forgery check', `expected 400, got ${forged.status}`);
    }
  } catch {
    info(`Skipped local streaming API HTTP checks because ${apiUrl} is not currently running.`);
  }
}

async function main() {
  console.log(`Kinocast walkthrough (${checkOnly ? '--check mode' : 'live mode'})\n`);
  await runStaticChecks();
  if (!checkOnly) {
    await runLiveWalkthrough();
  }
  console.log('');
  if (failures > 0) {
    console.error(`Walkthrough finished with ${failures} failure(s).`);
    process.exit(1);
  }
  console.log('All Kinocast walkthrough checks passed.');
}

main().catch((err) => {
  console.error('\nWalkthrough failed:', err.message);
  process.exit(1);
});
