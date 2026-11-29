#!/usr/bin/env node
// Automated walkthrough verification script for Carepoint.
//
// Modes:
//   node e2e/walkthrough.mjs --check   Validates app.json, referenced files, config, and local HTTP probes if running.
//   node e2e/walkthrough.mjs           Runs live checks against your LumoAuth organization and local services.

import { createHmac } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { api, call, callWithBearer, list, loadDotEnv, org, url } from '../seed/admin.mjs';

loadDotEnv();

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const checkOnly = process.argv.includes('--check');
const recordsApiUrl = (process.env.RECORDS_API_URL || 'http://localhost:8000').replace(/\/+$/, '');
const appUrl = (process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '');

let failures = 0;

function pass(message) {
  console.log(`PASS  ${message}`);
}

function warn(message) {
  console.log(`WARN  ${message}`);
}

function fail(message) {
  failures++;
  console.error(`FAIL  ${message}`);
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
    ...(app.parts ?? []).flatMap((p) =>
      (p.files ?? []).map((f) => (typeof f === 'string' ? f : f.path)),
    ),
  ].filter(Boolean);

  for (const rel of requiredFiles) {
    if (fs.existsSync(path.join(ROOT_DIR, rel))) {
      pass(`file exists: ${rel}`);
    } else {
      fail(`missing file named in app.json: ${rel}`);
    }
  }
}

async function verifyLocalEndpoints() {
  let apiRunning = false;
  try {
    const healthRes = await fetch(`${recordsApiUrl}/healthz`, {
      signal: AbortSignal.timeout(2500),
    });
    if (healthRes.ok) {
      const body = await healthRes.json().catch(() => null);
      if (body?.service === 'carepoint-records-api') {
        pass(
          `GET ${recordsApiUrl}/healthz returned 200 (service=${body.service}, region=${body.region})`,
        );
        apiRunning = true;
      } else {
        warn(
          `A different service is listening on ${recordsApiUrl} (not carepoint-records-api); skipping local FastAPI probes`,
        );
      }
    } else {
      warn(
        `GET ${recordsApiUrl}/healthz returned ${healthRes.status} (Carepoint Records API not active on this port); skipping local FastAPI probes`,
      );
    }
  } catch {
    warn(`Records API is not listening on ${recordsApiUrl}; skipping local FastAPI probes`);
  }

  if (apiRunning) {
    // Unauthenticated record reads must be refused with 401 (or 503 before .env is filled).
    const noTokenRes = await fetch(`${recordsApiUrl}/api/records/pat-1001`);
    if (noTokenRes.status === 401 || noTokenRes.status === 503) {
      pass(`GET /api/records/pat-1001 without bearer token refused (${noTokenRes.status})`);
    } else {
      fail(`GET /api/records/pat-1001 without token returned unexpected ${noTokenRes.status}`);
    }

    // Unauthenticated break-glass attempts must also be refused.
    const noTokenBg = await fetch(`${recordsApiUrl}/api/records/pat-2001/break-glass`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Unauthenticated probe test' }),
    });
    if (noTokenBg.status === 401 || noTokenBg.status === 503) {
      pass(`POST /api/records/pat-2001/break-glass without token refused (${noTokenBg.status})`);
    } else {
      fail(`POST /api/records/pat-2001/break-glass returned unexpected ${noTokenBg.status}`);
    }
  }

  // Probe Next.js break-glass webhook signature enforcement if running locally.
  try {
    const unsignedRes = await fetch(`${appUrl}/api/webhooks/break-glass`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-LumoAuth-Event': 'webhook.test' },
      body: JSON.stringify({ event: 'webhook.test', data: {} }),
      signal: AbortSignal.timeout(2500),
    });
    if (unsignedRes.status === 401) {
      pass('POST /api/webhooks/break-glass rejects unsigned payloads (401)');
    } else if (process.env.ALLOW_UNSIGNED_WEBHOOKS === '1' && unsignedRes.ok) {
      pass('POST /api/webhooks/break-glass accepted tunnel payload (ALLOW_UNSIGNED_WEBHOOKS=1)');
    } else {
      fail(`POST /api/webhooks/break-glass unsigned probe returned ${unsignedRes.status}`);
    }

    const secret = process.env.BREAK_GLASS_WEBHOOK_SECRET || '';
    if (secret) {
      const ts = Math.floor(Date.now() / 1000);
      const deliveryId = `e2e_${Date.now()}`;
      const raw = JSON.stringify({
        event: 'carepoint.break_glass.granted',
        data: {
          grant_id: deliveryId,
          clinician_name: 'Dr. Marcus Cole',
          record_id: 'pat-1001',
          reason: 'Walkthrough webhook verification probe',
        },
      });
      const sig = createHmac('sha256', secret)
        .update(`${ts}.${deliveryId}.`)
        .update(raw)
        .digest('hex');
      const signedRes = await fetch(`${appUrl}/api/webhooks/break-glass`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-LumoAuth-Event': 'carepoint.break_glass.granted',
          'X-LumoAuth-Delivery': deliveryId,
          'X-LumoAuth-Signature': `kid=e2e,t=${ts},id=${deliveryId},v1=${sig}`,
        },
        body: raw,
      });
      if (signedRes.ok) {
        pass('POST /api/webhooks/break-glass verified signed HMAC-SHA256 delivery (200)');
      } else {
        fail(`Signed webhook delivery returned ${signedRes.status}`);
      }
    }
  } catch {
    warn(`Clinical portal is not listening on ${appUrl}; skipping local webhook probes`);
  }
}

async function verifyLiveOrganization() {
  const apiKey = process.env.LUMOAUTH_API_KEY || '';
  if (!org || !apiKey) {
    fail('Live mode requires LUMOAUTH_ORG_ID and LUMOAUTH_API_KEY in .env (run `npm run seed` first).');
    return;
  }

  console.log(`\nRunning live organization checks against ${api}...`);

  // 1. Verify seeded ABAC attribute definitions exist.
  const attrs = await list('/abac/attributes');
  const slugs = new Set(attrs.map((a) => a.slug));
  for (const requiredSlug of [
    'department',
    'on_shift',
    'care_team',
    'record_care_team',
    'legal_hold',
    'network_zone',
    'break_glass_active',
  ]) {
    if (slugs.has(requiredSlug)) {
      pass(`ABAC attribute definition exists: ${requiredSlug}`);
    } else {
      fail(`Missing ABAC attribute definition: ${requiredSlug} (run \`npm run seed\`)`);
    }
  }

  // 2. Verify care-team, break-glass, and legal-hold policies exist.
  const policies = await list('/abac/policies');
  const policyNames = new Set(policies.map((p) => p.name));
  for (const expectedName of [
    'Care team cardiology reads and writes records',
    'Break-glass emergency clinical read',
    'Deny records on legal hold',
  ]) {
    if (policyNames.has(expectedName)) {
      pass(`ABAC policy exists: "${expectedName}"`);
    } else {
      fail(`Missing ABAC policy: "${expectedName}" (run \`npm run seed\`)`);
    }
  }

  // 3. Verify MFA policy requires a second factor.
  const mfa = (await call('GET', '/admin/policies/mfa')).data ?? {};
  if (mfa.requirement === 'required') {
    pass(`MFA policy requires a second factor (step_up_max_age=${mfa.step_up_max_age_seconds}s)`);
  } else {
    warn(`MFA policy requirement is "${mfa.requirement}" (expected "required")`);
  }

  // 4. Verify seeded clinician and patient accounts exist.
  const users = await list('/admin/users');
  const emails = new Set(users.map((u) => (u.email || '').toLowerCase()));
  for (const email of [
    'elena.rossi@northwind-health.example.com',
    'marcus.cole@northwind-health.example.com',
    'priya.nair@northwind-health.example.com',
    'sofia.lindqvist@example.com',
  ]) {
    if (emails.has(email)) {
      pass(`Seeded user exists: ${email}`);
    } else {
      fail(`Missing seeded user: ${email}`);
    }
  }

  // 5. Optional live ABAC evaluation if an admin Bearer access token is set.
  const bearer = process.env.LUMOAUTH_ADMIN_ACCESS_TOKEN || '';
  if (bearer) {
    const allowDecision = await callWithBearer('POST', '/abac/check', bearer, {
      resourceType: 'patient_record',
      resourceId: 'pat-1001',
      action: 'read',
      environment: { network_zone: 'hospital', break_glass_active: false },
    });
    pass(
      `Live POST /abac/check pat-1001 (hospital) -> allowed=${allowDecision.allowed} (${allowDecision.reason})`,
    );

    const holdDecision = await callWithBearer('POST', '/abac/check', bearer, {
      resourceType: 'patient_record',
      resourceId: 'pat-1002',
      action: 'read',
      environment: { network_zone: 'hospital', break_glass_active: true },
    });
    if (holdDecision.allowed === false) {
      pass(`Live POST /abac/check pat-1002 (legal_hold=true) denied even with break-glass (${holdDecision.reason})`);
    } else {
      fail('Expected pat-1002 (legal_hold=true) to be denied by explicit deny policy');
    }
  } else {
    warn(
      `Set LUMOAUTH_ADMIN_ACCESS_TOKEN (user token with abac:read) to run live /abac/check assertions, or open ${appUrl} to complete the browser walkthrough.`,
    );
  }

  // 6. Check EU residency hint.
  if (url.includes('eu.app.lumoauth.dev')) {
    pass('Organization points to the EU region (https://eu.app.lumoauth.dev)');
  } else {
    warn(`LUMOAUTH_URL is ${url}; use https://eu.app.lumoauth.dev for EU GDPR data residency`);
  }
}

console.log(`Carepoint walkthrough (${checkOnly ? 'check mode' : 'live mode'})\n`);
verifyStaticStructure();
await verifyLocalEndpoints();

if (!checkOnly) {
  await verifyLiveOrganization();
}

console.log(failures === 0 ? '\nAll checks passed.' : `\n${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
