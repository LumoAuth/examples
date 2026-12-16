#!/usr/bin/env node
/**
 * End-to-end walkthrough and configuration check for Kinocast.
 *
 *   node e2e/walkthrough.mjs --check   Offline: files, app.json, and the logout token verifier.
 *   node e2e/walkthrough.mjs           Everything above, then the walkthrough of the page in two
 *                                      browsers (a TV and a phone) against your organization.
 *                                      Needs a filled-in .env, `npm run dev` in another terminal,
 *                                      and `npm install && npx playwright install chromium` once.
 */

import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT_DIR, loadEnvFile } from '../seed/admin.mjs';

loadEnvFile();

const checkOnly = process.argv.includes('--check');
const apiUrl = (process.env.API_URL || `http://localhost:${process.env.API_PORT || '4100'}`).replace(/\/+$/, '');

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
    'api/src/household.mjs',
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
    'e2e/live.mjs',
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

  console.log('\n2. Checking the logout token verifier and the TV registry');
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
      clientId: testClientId,
      tokenIat: Math.floor(Date.now() / 1000) - 5,
      accessToken: 'not-a-real-token',
    });
    const attached = store.attachSseClient({
      deviceId: device.deviceId,
      ticket: streamTicket,
      res: fakeRes,
    });
    if (!attached.ok) {
      fail('SSE ticket attachment', attached.error);
    }

    // A valid logout token verifies, and a signed-out TV gets an SSE `event: logout`.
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
    store.revokeTokensOf(verified.claims.sub);
    const { pushedStreams } = store.signOutDevice(device.deviceId, { reason: 'test', message: 'Signed out.' });
    const refused = store.isTokenRevoked({ sub: device.sub, iat: device.tokenIat });
    const gotSseLogout = sseFrames.some((f) => f.startsWith('event: logout\n'));
    const leaksToken = JSON.stringify(store.listDevices()).includes('not-a-real-token');

    // Stop the heartbeat timer that attachSseClient started.
    for (const fn of closeListeners) fn();

    if (pushedStreams === 1 && refused && gotSseLogout && !leaksToken) {
      pass('Logout token verified, older tokens refused, TV told over SSE', `sub=${verified.claims.sub}`);
    } else {
      fail('Sign-out of a TV', 'expected a refused token and one SSE logout frame');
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
      pass('A replayed logout token (same jti) is rejected');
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
      pass('A logout token with a nonce is rejected');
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

async function main() {
  console.log(`Kinocast walkthrough (${checkOnly ? '--check mode' : 'live mode'})\n`);
  await runStaticChecks();
  if (!checkOnly) {
    const { runLiveWalkthrough } = await import('./live.mjs');
    console.log('\n4. The walkthrough in two browsers');
    await runLiveWalkthrough({ pass, fail, info });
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
