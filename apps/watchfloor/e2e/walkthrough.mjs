#!/usr/bin/env node
// Automated end-to-end walkthrough verification for Watchfloor.
//
// Modes:
//   node e2e/walkthrough.mjs --check   Offline/local check: validates all files, app.json,
//                                      .env.example, JS syntax, sandbox-org guard on
//                                      scripts/attack-sandbox.mjs, ES256 SET signing/JWKS
//                                      verification, and probes local receiver/collector if running.
//   node e2e/walkthrough.mjs           Live walkthrough against your LumoAuth sandbox
//                                      organization and running Watchfloor receiver:
//                                        1. Verifies LumoAuth SSF transmitter metadata & JWKS
//                                        2. Probes receiver /api/health, /api/config, /ssf/jwks.json
//                                        3. Exercises POST /api/self-test (HMAC webhook + CAEP SET + OCSF)
//                                        4. Posts a sample OCSF 1.3 event to POST /siem/ocsf
//                                        5. Queries GET /api/audit-logs through the Admin API
//                                        6. Tests POST /ssf/receive bearer enforcement
//                                        7. Previews (or pushes live when configured) an inbound CAEP SET
//                                        8. Confirms "How this works" steps appear in GET /api/events
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTransmitterKeyStore } from '../receiver/src/ssf.mjs';

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHECK_MODE = process.argv.includes('--check');

const PLACEHOLDERS = new Set([
  '',
  'REPLACE_ME',
  'your-org-slug',
  'sandbox-your-org',
  'lmk_REPLACE_ME',
  'whsec_REPLACE_ME',
  'ssfb_REPLACE_ME',
  'ssfr_REPLACE_ME',
]);

function loadDotEnv(filePath = path.join(APP_ROOT, '.env')) {
  if (!fs.existsSync(filePath)) return false;
  for (const rawLine of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const stripped = line.startsWith('export ') ? line.slice(7).trim() : line;
    const eq = stripped.indexOf('=');
    if (eq <= 0) continue;
    const key = stripped.slice(0, eq).trim();
    let value = stripped.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined || process.env[key] === '') {
      process.env[key] = value;
    }
  }
  return true;
}

function isSet(value) {
  return typeof value === 'string' && value.trim() !== '' && !PLACEHOLDERS.has(value.trim());
}

/** Verifies an ES256 compact JWS using Node's built-in crypto against a public JWK. */
function verifyEs256WithJwk(compactJwt, publicJwk) {
  const [h, p, s] = compactJwt.split('.');
  assert.ok(h && p && s, 'Expected a 3-part compact JWS');
  const publicKey = crypto.createPublicKey({ key: publicJwk, format: 'jwk' });
  const ok = crypto.verify(
    'sha256',
    Buffer.from(`${h}.${p}`, 'ascii'),
    { key: publicKey, dsaEncoding: 'ieee-p1363' },
    Buffer.from(s, 'base64url'),
  );
  assert.equal(ok, true, 'ES256 JWS signature did not verify against public JWK');
  return {
    header: JSON.parse(Buffer.from(h, 'base64url').toString('utf8')),
    payload: JSON.parse(Buffer.from(p, 'base64url').toString('utf8')),
  };
}

async function probeLocalReceiver(receiverUrl) {
  let healthResp;
  try {
    healthResp = await fetch(`${receiverUrl}/api/health`);
  } catch {
    console.log(`  - Watchfloor receiver not running at ${receiverUrl} (skipped live HTTP probe).`);
    return false;
  }

  assert.equal(healthResp.status, 200, `GET ${receiverUrl}/api/health returned ${healthResp.status}`);
  const health = await healthResp.json();
  assert.equal(health.service, 'watchfloor-receiver', 'Unexpected /api/health service name');
  console.log(`  [ok] GET ${receiverUrl}/api/health -> configured=${health.configured}, kid=${health.jwksKid.slice(0, 12)}...`);

  const jwksResp = await fetch(`${receiverUrl}/ssf/jwks.json`);
  assert.equal(jwksResp.status, 200, `GET ${receiverUrl}/ssf/jwks.json returned ${jwksResp.status}`);
  const jwks = await jwksResp.json();
  assert.ok(Array.isArray(jwks.keys) && jwks.keys.length >= 1, 'Expected at least one key in /ssf/jwks.json');
  assert.equal(jwks.keys[0].alg, 'ES256', 'Expected ES256 key in /ssf/jwks.json');
  console.log(`  [ok] GET ${receiverUrl}/ssf/jwks.json -> ${jwks.keys.length} ES256 key(s) published`);

  const cfgResp = await fetch(`${receiverUrl}/api/config`);
  assert.equal(cfgResp.status, 200, `GET ${receiverUrl}/api/config returned ${cfgResp.status}`);
  const cfg = await cfgResp.json();
  assert.ok(Array.isArray(cfg.envChecks) && cfg.envChecks.length >= 5, 'Expected first-run envChecks on /api/config');
  console.log(`  [ok] GET ${receiverUrl}/api/config -> ${cfg.envChecks.length} env check(s), ${cfg.portalChecklist.length} portal link(s)`);

  return true;
}

async function probeLocalCollector(collectorUrl) {
  try {
    const resp = await fetch(`${collectorUrl}/v1/logs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        resourceLogs: [
          {
            resource: {
              attributes: [{ key: 'service.name', value: { stringValue: 'watchfloor-walkthrough' } }],
            },
            scopeLogs: [
              {
                scope: { name: 'lumoauth.audit', version: '2.0' },
                logRecords: [
                  {
                    timeUnixNano: String(BigInt(Date.now()) * 1_000_000n),
                    severityNumber: 9,
                    severityText: 'INFO',
                    body: { stringValue: 'Watchfloor walkthrough probe log record' },
                    attributes: [
                      { key: 'event.name', value: { stringValue: 'integration.test' } },
                      { key: 'event.outcome', value: { stringValue: 'success' } },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      }),
    });
    assert.equal(resp.status, 200, `Collector POST /v1/logs returned HTTP ${resp.status}`);
    console.log(`  [ok] POST ${collectorUrl}/v1/logs -> HTTP 200 (OpenTelemetry Collector reachable)`);
    return true;
  } catch {
    console.log(`  - OpenTelemetry Collector not running at ${collectorUrl} (skipped collector probe).`);
    return false;
  }
}

async function runCheckMode() {
  console.log('Watchfloor — check mode (--check)\n');

  const requiredFiles = [
    'README.md',
    '.env.example',
    'package.json',
    'compose.yaml',
    'app.json',
    'seed/admin.mjs',
    'seed/seed.mjs',
    'receiver/package.json',
    'receiver/Dockerfile',
    'receiver/src/verify.mjs',
    'receiver/src/ssf.mjs',
    'receiver/src/server.mjs',
    'receiver/src/dashboard.html',
    'collector/otel-collector-config.yaml',
    'scripts/attack-sandbox.mjs',
    'scripts/send-caep-signal.mjs',
    'e2e/walkthrough.mjs',
  ];

  for (const rel of requiredFiles) {
    assert.ok(fs.existsSync(path.join(APP_ROOT, rel)), `Missing required file: ${rel}`);
  }
  console.log(`  [ok] All ${requiredFiles.length} required Watchfloor files exist.`);

  // Validate app.json and .env.example alignment.
  const manifest = JSON.parse(fs.readFileSync(path.join(APP_ROOT, 'app.json'), 'utf8'));
  const envExample = fs.readFileSync(path.join(APP_ROOT, '.env.example'), 'utf8');
  for (const entry of manifest.env ?? []) {
    const name = typeof entry === 'string' ? entry : entry.name;
    assert.ok(envExample.includes(`${name}=`), `.env.example is missing ${name}`);
  }
  for (const part of manifest.parts ?? []) {
    for (const file of part.files ?? []) {
      const filePath = typeof file === 'string' ? file : file.path;
      assert.ok(fs.existsSync(path.join(APP_ROOT, filePath)), `app.json names missing file: ${filePath}`);
    }
  }
  console.log(`  [ok] app.json validated (${manifest.parts.length} parts, ${manifest.env.length} env vars).`);

  // Syntax-check every .mjs file.
  const jsFiles = [
    'seed/admin.mjs',
    'seed/seed.mjs',
    'receiver/src/verify.mjs',
    'receiver/src/ssf.mjs',
    'receiver/src/server.mjs',
    'scripts/attack-sandbox.mjs',
    'scripts/send-caep-signal.mjs',
    'e2e/walkthrough.mjs',
  ];
  for (const file of jsFiles) {
    const check = spawnSync(process.execPath, ['--check', file], { cwd: APP_ROOT, encoding: 'utf8' });
    assert.equal(check.status, 0, `Syntax check failed for ${file}:\n${check.stderr}`);
  }
  console.log(`  [ok] Node.js syntax check passed for all ${jsFiles.length} .mjs files.`);

  // Verify strict sandbox-only guard on scripts/attack-sandbox.mjs.
  const nonSandboxRun = spawnSync(process.execPath, ['scripts/attack-sandbox.mjs', '--dry-run'], {
    cwd: APP_ROOT,
    encoding: 'utf8',
    env: {
      ...process.env,
      LUMOAUTH_ORG_ID: 'northwind-prod',
      ALLOW_NON_SANDBOX_TEST: '',
    },
  });
  assert.notEqual(
    nonSandboxRun.status,
    0,
    'scripts/attack-sandbox.mjs MUST refuse to run when LUMOAUTH_ORG_ID does not start with sandbox-',
  );
  console.log('  [ok] Safety guard verified: scripts/attack-sandbox.mjs refused non-sandbox org "northwind-prod".');

  const sandboxDryRun = spawnSync(process.execPath, ['scripts/attack-sandbox.mjs', '--dry-run'], {
    cwd: APP_ROOT,
    encoding: 'utf8',
    env: {
      ...process.env,
      LUMOAUTH_ORG_ID: 'sandbox-northwind-test',
      ALLOW_NON_SANDBOX_TEST: '',
    },
  });
  assert.equal(sandboxDryRun.status, 0, `Sandbox dry-run failed:\n${sandboxDryRun.stderr}`);
  console.log('  [ok] Sandbox dry-run passed for "sandbox-northwind-test".');

  // Verify ES256 CAEP SET signing and JWKS verification.
  const tempKey = path.join(os.tmpdir(), `watchfloor-check-${process.pid}.pem`);
  try {
    const store = createTransmitterKeyStore(tempKey);
    const jwks = store.getPublicJwks();
    const signed = store.buildSessionRevokedSet({
      issuer: 'https://watchfloor.northwind-labs.example',
      audience: 'https://app.lumoauth.dev/orgs/sandbox-northwind',
      subjectEmail: 'maya.chen@northwind-labs.example',
      reason: 'Walkthrough check',
    });
    const decoded = verifyEs256WithJwk(signed.jwt, jwks.keys[0]);
    assert.equal(decoded.header.typ, 'secevent+jwt');
    assert.equal(decoded.header.alg, 'ES256');
    assert.equal(decoded.header.kid, jwks.keys[0].kid);
    assert.equal(decoded.payload.sub_id.email, 'maya.chen@northwind-labs.example');
    console.log('  [ok] ES256 CAEP session-revoked SET signed and verified against generated JWKS.');

    const cliDryRun = spawnSync(process.execPath, ['scripts/send-caep-signal.mjs', '--dry-run'], {
      cwd: APP_ROOT,
      encoding: 'utf8',
      env: {
        ...process.env,
        LUMOAUTH_ORG_ID: 'sandbox-northwind',
        SSF_SIGNING_PRIVATE_KEY_PATH: tempKey,
      },
    });
    assert.equal(cliDryRun.status, 0, `send-caep-signal.mjs --dry-run failed:\n${cliDryRun.stderr}`);
    console.log('  [ok] scripts/send-caep-signal.mjs --dry-run passed.');
  } finally {
    if (fs.existsSync(tempKey)) fs.unlinkSync(tempKey);
  }

  // Probe local services if running.
  loadDotEnv();
  const receiverUrl = (process.env.RECEIVER_URL || 'http://localhost:3000').replace(/\/+$/, '');
  const collectorUrl = (process.env.COLLECTOR_URL || 'http://localhost:4318').replace(/\/+$/, '');
  await probeLocalReceiver(receiverUrl);
  await probeLocalCollector(collectorUrl);

  console.log('\nCheck mode passed.');
}

async function runLiveWalkthrough() {
  loadDotEnv();

  const baseUrl = (process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
  const orgId = (process.env.LUMOAUTH_ORG_ID || '').trim();
  const apiKey = (process.env.LUMOAUTH_API_KEY || '').trim();
  const receiverUrl = (process.env.RECEIVER_URL || 'http://localhost:3000').replace(/\/+$/, '');
  const collectorUrl = (process.env.COLLECTOR_URL || 'http://localhost:4318').replace(/\/+$/, '');

  if (!isSet(orgId) || !isSet(apiKey)) {
    console.error('Live walkthrough requires LUMOAUTH_ORG_ID and LUMOAUTH_API_KEY in .env.');
    console.error('Run `npm run seed`, or run `npm run test:e2e:check` for offline verification.');
    process.exit(1);
  }

  console.log('Watchfloor — live walkthrough\n');

  // 1. Discover LumoAuth SSF transmitter metadata.
  const ssfWellKnown = `${baseUrl}/orgs/${encodeURIComponent(orgId)}/api/v1/.well-known/ssf-configuration`;
  const ssfResp = await fetch(ssfWellKnown, { headers: { Accept: 'application/json' } });
  assert.equal(ssfResp.status, 200, `GET ${ssfWellKnown} returned HTTP ${ssfResp.status}`);
  const ssfMeta = await ssfResp.json();
  assert.ok(ssfMeta.jwks_uri, 'Expected jwks_uri in SSF transmitter metadata');
  console.log(`  [ok] Step 1: Verified LumoAuth SSF metadata (issuer=${ssfMeta.issuer}).`);

  // 2. Probe Watchfloor receiver.
  const receiverUp = await probeLocalReceiver(receiverUrl);
  assert.ok(receiverUp, `Start the Watchfloor receiver first (\`npm run dev\`) at ${receiverUrl}.`);

  // 3. Run local cryptographic self-test (HMAC webhook + CAEP SET + OCSF).
  const selfTestResp = await fetch(`${receiverUrl}/api/self-test`, { method: 'POST' });
  assert.equal(selfTestResp.status, 200, `POST ${receiverUrl}/api/self-test returned HTTP ${selfTestResp.status}`);
  const selfTest = await selfTestResp.json();
  assert.equal(selfTest.ok, true, 'Self-test did not return ok=true');
  console.log(`  [ok] Step 2: Cryptographic self-test passed (webhook=${selfTest.webhookDeliveryId}, set=${selfTest.setJti}).`);

  // 4. Post a sample OCSF 1.3 event to POST /siem/ocsf (mirrors to OTel Collector if running).
  const ocsfResp = await fetch(`${receiverUrl}/siem/ocsf`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(isSet(process.env.SIEM_OCSF_BEARER_TOKEN)
        ? { Authorization: `Bearer ${process.env.SIEM_OCSF_BEARER_TOKEN.trim()}` }
        : {}),
    },
    body: JSON.stringify({
      class_uid: 3002,
      severity_id: 3,
      status_id: 2,
      status: 'failure',
      time: Date.now(),
      message: 'Walkthrough OCSF 1.3 authentication event',
      metadata: {
        uid: `walkthrough_${Date.now()}`,
        version: '1.3.0',
        labels: ['event_type:login.failed'],
      },
      actor: { user: { name: `spray-test-1@${process.env.SPRAY_TARGET_DOMAIN || 'northwind-labs.example'}` } },
      src_endpoint: { ip: '203.0.113.0/24' },
    }),
  });
  assert.equal(ocsfResp.status, 200, `POST ${receiverUrl}/siem/ocsf returned HTTP ${ocsfResp.status}`);
  const ocsfBody = await ocsfResp.json();
  console.log(`  [ok] Step 3: OCSF 1.3 ingestion accepted (${ocsfBody.accepted} event, forwardedToCollector=${ocsfBody.forwardedToCollector}).`);

  // 5. Query LumoAuth Audit Logs through the receiver.
  const auditResp = await fetch(`${receiverUrl}/api/audit-logs?limit=5`);
  assert.equal(auditResp.status, 200, `GET ${receiverUrl}/api/audit-logs returned HTTP ${auditResp.status}`);
  const auditBody = await auditResp.json();
  assert.ok(Array.isArray(auditBody.entries), 'Expected entries array from /api/audit-logs');
  console.log(`  [ok] Step 4: Loaded ${auditBody.entries.length} audit log entry(ies) from LumoAuth Admin API.`);

  // 6. Test POST /ssf/receive bearer rejection when SSF_BEARER_TOKEN is configured.
  if (isSet(process.env.SSF_BEARER_TOKEN)) {
    const badBearerResp = await fetch(`${receiverUrl}/ssf/receive`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/secevent+jwt',
        Authorization: 'Bearer wrong-token',
      },
      body: 'invalid.jwt.body',
    });
    assert.equal(badBearerResp.status, 401, 'Expected HTTP 401 for wrong SSF bearer token');
    console.log('  [ok] Step 5: POST /ssf/receive rejected an invalid bearer token with HTTP 401.');
  }

  // 7. Inbound CAEP signal preview (or live push if inbound stream is configured).
  const inboundConfigured = isSet(process.env.SSF_INBOUND_STREAM_ID) && isSet(process.env.SSF_INBOUND_BEARER);
  const signalResp = await fetch(`${receiverUrl}/api/send-signal`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: `maya.chen@${process.env.SPRAY_TARGET_DOMAIN || 'northwind-labs.example'}`,
      dryRun: !inboundConfigured,
    }),
  });
  assert.ok(
    signalResp.status === 200 || signalResp.status === 202,
    `POST ${receiverUrl}/api/send-signal returned HTTP ${signalResp.status}`,
  );
  console.log(
    `  [ok] Step 6: Inbound CAEP session-revoked ${inboundConfigured ? 'pushed live (HTTP 202)' : 'signed and previewed (dry-run)'}.`,
  );

  // 8. Verify "How this works" trace events recorded.
  const eventsResp = await fetch(`${receiverUrl}/api/events`);
  assert.equal(eventsResp.status, 200);
  const eventsBody = await eventsResp.json();
  assert.ok(Array.isArray(eventsBody.steps) && eventsBody.steps.length >= 3, 'Expected recorded steps in /api/events');
  console.log(`  [ok] Step 7: /api/events recorded ${eventsBody.steps.length} "How this works" steps.`);

  await probeLocalCollector(collectorUrl);
  console.log('\nLive walkthrough passed.');
}

(CHECK_MODE ? runCheckMode() : runLiveWalkthrough()).catch((error) => {
  console.error(`\nWalkthrough failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
