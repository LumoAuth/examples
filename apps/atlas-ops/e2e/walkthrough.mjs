#!/usr/bin/env node
// End-to-end walkthrough verifier for Atlas Ops.
//
// Modes:
//   node e2e/walkthrough.mjs --check   Validates app manifest, files, config, and local endpoints if running.
//   node e2e/walkthrough.mjs           Runs live checks against your LumoAuth sandbox organization and local services.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { api, call, loadDotEnv, org, url } from '../seed/admin.mjs';

loadDotEnv();

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const checkOnly = process.argv.includes('--check');
const remediationUrl = (process.env.REMEDIATION_SERVICE_URL || 'http://localhost:8080').replace(/\/+$/, '');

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

async function verifyLocalEndpoints() {
  let healthRes;
  try {
    healthRes = await fetch(`${remediationUrl}/healthz`, { signal: AbortSignal.timeout(2500) });
  } catch {
    warn(`remediation-service is not listening on ${remediationUrl}; skipping live HTTP probes`);
    return false;
  }

  if (healthRes.ok) {
    const body = await healthRes.json();
    pass(`GET ${remediationUrl}/healthz returned 200 (service=${body.service})`);
  } else {
    fail(`GET ${remediationUrl}/healthz returned ${healthRes.status}`);
  }

  // Verify unauthenticated / non-DPoP rollback attempts are rejected with 401.
  const noTokenRes = await fetch(`${remediationUrl}/api/rollbacks`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ incident_id: 'INC-CHECK', service: 'checkout-staging', target_revision: 'v2.14.2' }),
  });
  if (noTokenRes.status === 401 || noTokenRes.status === 503) {
    pass(`POST /api/rollbacks without DPoP proof refused (${noTokenRes.status})`);
  } else {
    fail(`POST /api/rollbacks without DPoP proof returned unexpected status ${noTokenRes.status}`);
  }

  // Verify unauthorized SSF/CAEP delivery is rejected.
  const badSsfRes = await fetch(`${remediationUrl}/ssf/events`, {
    method: 'POST',
    headers: { Authorization: 'Bearer wrong-token', 'Content-Type': 'application/secevent+jwt' },
    body: 'not-a-valid-set',
  });
  if (badSsfRes.status === 401 || badSsfRes.status === 503) {
    pass(`POST /ssf/events with invalid bearer refused (${badSsfRes.status})`);
  } else {
    fail(`POST /ssf/events with invalid bearer returned unexpected status ${badSsfRes.status}`);
  }

  return true;
}

async function verifyLiveOrganization(localRunning) {
  const apiKey = process.env.LUMOAUTH_API_KEY || '';
  const triageId = process.env.TRIAGE_AGENT_ID || '';
  const deployId = process.env.DEPLOY_AGENT_ID || '';

  if (!org || !apiKey || !triageId || !deployId) {
    fail('Live mode needs LUMOAUTH_ORG_ID, LUMOAUTH_API_KEY, TRIAGE_AGENT_ID, and DEPLOY_AGENT_ID in .env (run `npm run seed` first).');
    return;
  }

  console.log(`\nRunning live walkthrough checks against ${api}...`);

  // 1. Verify both workload agents are registered with workload identity and DPoP.
  const { data: triage } = await call('GET', `/admin/agents/${triageId}`);
  if (triage?.identityType === 'workload' && triage?.workloadIdentityProvider === 'github') {
    pass(`Triage agent ${triageId} bound to GitHub workload (${triage.workloadIdentity})`);
  } else {
    fail(`Triage agent ${triageId} is not configured as a GitHub workload agent`);
  }

  const { data: deploy } = await call('GET', `/admin/agents/${deployId}`);
  if (deploy?.identityType === 'workload' && deploy?.dpopBoundAccessTokens) {
    pass(`Deploy agent ${deployId} bound to ${deploy.workloadIdentityProvider} with DPoP required`);
  } else {
    fail(`Deploy agent ${deployId} is missing workload binding or dpopBoundAccessTokens`);
  }

  // 2. Check Zanzibar relationships for checkout-staging and checkout-prod.
  for (const service of ['service:checkout-staging', 'service:checkout-prod']) {
    const check = await call('POST', '/zanzibar/check', {
      object: service,
      relation: 'deployer',
      user: `agent:${deployId}`,
    });
    if (check?.allowed) {
      pass(`Zanzibar allows agent:${deployId} as deployer of ${service}`);
    } else {
      warn(`Zanzibar denied agent:${deployId} as deployer of ${service} — add the tuple in ${url}/orgs/${org}/portal/zanzibar`);
    }
  }

  // 3. Trigger a sample alert if remediation-service is running locally.
  if (localRunning) {
    const alertRes = await fetch(`${remediationUrl}/api/alerts`, { method: 'POST' });
    if (alertRes.status === 201) {
      const { incident } = await alertRes.json();
      pass(`Triggered sample alert ${incident.id} on remediation-service`);
    } else {
      fail(`POST /api/alerts returned ${alertRes.status}`);
    }
  }

  // 4. Exercise the fleet kill switch (suspend -> verify status -> resume).
  await call('POST', `/admin/agents/${deployId}/disable`);
  const { data: suspended } = await call('GET', `/admin/agents/${deployId}`);
  if (suspended?.status === 'suspended') {
    pass(`Kill switch suspended ${deployId}`);
  } else {
    fail(`Expected ${deployId} to be suspended, got ${suspended?.status}`);
  }

  await call('POST', `/admin/agents/${deployId}/enable`);
  const { data: resumed } = await call('GET', `/admin/agents/${deployId}`);
  if (resumed?.status === 'active') {
    pass(`Resumed ${deployId} back to active`);
  } else {
    fail(`Expected ${deployId} to be active after resume, got ${resumed?.status}`);
  }
}

console.log(`Atlas Ops walkthrough (${checkOnly ? 'check mode' : 'live mode'})\n`);
verifyStaticStructure();
const localRunning = await verifyLocalEndpoints();

if (!checkOnly) {
  await verifyLiveOrganization(localRunning);
}

console.log(failures === 0 ? '\nAll checks passed.' : `\n${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
