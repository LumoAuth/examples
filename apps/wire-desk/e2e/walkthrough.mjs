#!/usr/bin/env node
// Automated end-to-end walkthrough verification for Wire Desk.
//
// Modes:
//   node e2e/walkthrough.mjs --check   Validates all files, app.json, .env.example,
//                                      Python syntax, and probes local Payments API if running.
//   node e2e/walkthrough.mjs           Runs live non-interactive verification against your
//                                      LumoAuth organization and local Payments API:
//                                        1. DPoP-bound client_credentials authentication
//                                        2. Bearer-without-DPoP refusal check on /agents/me
//                                        3. Ask API preflight checks (`wires:plan` allowed,
//                                           `payment:transfer` denied) with W3C traceparent
//                                        4. Resource-scoped DPoP token exchange for Payments API
//                                        5. Payments API 403 refusal without RFC 9396 approval +
//                                           `Insufficient-Authorization-Details` hint verification
//                                        6. `/how-this-works` inspection check with trace ID
//   node e2e/walkthrough.mjs --full    Also runs the interactive LangGraph agent (`--demo-plan`)
//                                      for live phone push approval and wire execution.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHECK_MODE = process.argv.includes('--check');
const FULL_MODE = process.argv.includes('--full') || process.env.RUN_HITL === '1';

const PLACEHOLDERS = new Set([
  '',
  'REPLACE_ME',
  'your-org-slug',
  'lmk_REPLACE_ME',
  'agt_REPLACE_ME',
  'mcp_REPLACE_ME',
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

function b64url(input) {
  return Buffer.from(input).toString('base64url');
}

function decodeJwtPayload(token) {
  const parts = token.split('.');
  assert.equal(parts.length, 3, 'Expected a three-part JWT');
  return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
}

function createDpopSigner() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwkFull = publicKey.export({ format: 'jwk' });
  const publicJwk = { kty: jwkFull.kty, crv: jwkFull.crv, x: jwkFull.x, y: jwkFull.y };
  // RFC 7638 canonical JWK thumbprint for EC keys (lexicographical key order).
  const canonical = JSON.stringify({
    crv: publicJwk.crv,
    kty: publicJwk.kty,
    x: publicJwk.x,
    y: publicJwk.y,
  });
  const thumbprint = crypto.createHash('sha256').update(canonical).digest('base64url');

  function proof(method, rawUrl, { accessToken = null, nonce = null } = {}) {
    const parsed = new URL(rawUrl);
    const htu = `${parsed.protocol}//${parsed.host}${parsed.pathname || '/'}`;
    const header = { typ: 'dpop+jwt', alg: 'ES256', jwk: publicJwk };
    const claims = {
      jti: crypto.randomBytes(24).toString('base64url'),
      htm: method.toUpperCase(),
      htu,
      iat: Math.floor(Date.now() / 1000),
    };
    if (accessToken) {
      claims.ath = crypto.createHash('sha256').update(accessToken, 'ascii').digest('base64url');
    }
    if (nonce) {
      claims.nonce = nonce;
    }
    const signingInput = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(claims))}`;
    const sig = crypto.sign('sha256', Buffer.from(signingInput, 'ascii'), {
      key: privateKey,
      dsaEncoding: 'ieee-p1363',
    });
    return `${signingInput}.${sig.toString('base64url')}`;
  }

  return { thumbprint, proof };
}

async function fetchWithDpopNonceRetry(url, initFactory, signer, method, accessToken = null) {
  let nonce = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const dpopHeader = signer.proof(method, url, { accessToken, nonce });
    const resp = await fetch(url, initFactory(dpopHeader));
    const nextNonce = resp.headers.get('dpop-nonce');
    if (attempt === 0 && nextNonce && (resp.status === 400 || resp.status === 401)) {
      const cloned = await resp.clone().text();
      if (cloned.includes('use_dpop_nonce') || (resp.headers.get('www-authenticate') || '').includes('use_dpop_nonce')) {
        nonce = nextNonce;
        continue;
      }
    }
    return resp;
  }
  throw new Error(`DPoP nonce retry exhausted for ${method} ${url}`);
}

async function probeLocalPaymentsApi(paymentsApiUrl) {
  let healthResp;
  try {
    healthResp = await fetch(`${paymentsApiUrl}/health`);
  } catch {
    console.log(`  - Payments API not running at ${paymentsApiUrl} (skipped live HTTP probe).`);
    return false;
  }

  assert.equal(healthResp.status, 200, `GET ${paymentsApiUrl}/health returned ${healthResp.status}`);
  const health = await healthResp.json();
  assert.equal(health.service, 'wire-desk-payments-api', 'Unexpected /health service name');
  assert.equal(health.require_dpop, true, 'Payments API must enforce require_dpop=true');
  console.log(`  [ok] GET ${paymentsApiUrl}/health -> status=${health.status}, resource=${health.resource}`);

  const howResp = await fetch(`${paymentsApiUrl}/how-this-works`);
  assert.equal(howResp.status, 200, `GET ${paymentsApiUrl}/how-this-works returned ${howResp.status}`);
  const how = await howResp.json();
  assert.ok(Array.isArray(how.controls) && how.controls.length >= 4, 'Expected security controls on /how-this-works');
  console.log(`  [ok] GET ${paymentsApiUrl}/how-this-works -> ${how.controls.length} security controls documented`);

  const unauthResp = await fetch(`${paymentsApiUrl}/wires`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      vendor: 'Bluepeak Supplies',
      amount: '4500.00',
      currency: 'USD',
      invoice: 'INV-7741',
    }),
  });
  if (health.configured) {
    assert.equal(unauthResp.status, 401, 'Unauthenticated POST /wires must return HTTP 401');
    const challenge = unauthResp.headers.get('www-authenticate') || '';
    assert.ok(challenge.includes('DPoP'), `Expected DPoP challenge in WWW-Authenticate: ${challenge}`);
    console.log(`  [ok] POST ${paymentsApiUrl}/wires (no token) -> 401 (${challenge})`);
  } else {
    assert.equal(unauthResp.status, 503, 'Unconfigured Payments API must return HTTP 503 with setup hints');
    console.log(`  [ok] POST ${paymentsApiUrl}/wires (unconfigured) -> 503 with missing env guidance`);
  }

  return true;
}

async function runCheckMode() {
  console.log('Wire Desk — check mode (--check)\n');

  const requiredFiles = [
    'README.md',
    '.env.example',
    'package.json',
    'compose.yaml',
    'app.json',
    'seed/admin.mjs',
    'seed/seed.mjs',
    'payments-api/main.py',
    'payments-api/requirements.txt',
    'payments-api/Dockerfile',
    'agent/wire_agent.py',
    'agent/trace.py',
    'agent/requirements.txt',
    'agent/Dockerfile',
    'e2e/walkthrough.mjs',
  ];

  for (const rel of requiredFiles) {
    assert.ok(fs.existsSync(path.join(APP_ROOT, rel)), `Missing required file: ${rel}`);
  }
  console.log(`  [ok] All ${requiredFiles.length} required application files exist.`);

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

  const pyCompile = spawnSync(
    'python3',
    ['-m', 'py_compile', 'payments-api/main.py', 'agent/wire_agent.py', 'agent/trace.py'],
    { cwd: APP_ROOT, encoding: 'utf8' },
  );
  assert.equal(pyCompile.status, 0, `Python syntax check failed:\n${pyCompile.stderr}`);
  console.log('  [ok] Python syntax check passed (payments-api/main.py, agent/wire_agent.py, agent/trace.py).');

  const hasEnv = loadDotEnv();
  const baseUrl = (process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
  const org = isSet(process.env.LUMOAUTH_ORG_ID) ? process.env.LUMOAUTH_ORG_ID.trim() : '<org>';
  const requiredEnv = [
    ['LUMOAUTH_ORG_ID', `${baseUrl}/orgs/${org}/portal/onboarding`],
    ['AGENT_CLIENT_ID', `${baseUrl}/orgs/${org}/portal/agents`],
    ['AGENT_CLIENT_SECRET', `${baseUrl}/orgs/${org}/portal/agents`],
    ['APPROVER_EMAIL', `${baseUrl}/orgs/${org}/account`],
  ];
  const missingEnv = requiredEnv.filter(([key]) => !isSet(process.env[key]));
  if (!hasEnv || missingEnv.length > 0) {
    console.log('  - Live organization credentials not yet configured in .env:');
    for (const [key, link] of missingEnv) {
      console.log(`      ${key} -> ${link}`);
    }
  } else {
    console.log('  [ok] Required .env credentials are populated.');
  }

  const paymentsApiUrl = (process.env.PAYMENTS_API_URL || 'http://localhost:8001').replace(/\/+$/, '');
  await probeLocalPaymentsApi(paymentsApiUrl);
  console.log('\nCheck mode passed.');
}

async function runLiveWalkthrough() {
  loadDotEnv();

  const baseUrl = (process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
  const orgId = (process.env.LUMOAUTH_ORG_ID || '').trim();
  const clientId = (process.env.AGENT_CLIENT_ID || '').trim();
  const clientSecret = (process.env.AGENT_CLIENT_SECRET || '').trim();
  const paymentsApiUrl = (process.env.PAYMENTS_API_URL || 'http://localhost:8001').replace(/\/+$/, '');
  const paymentsResourceUri = (process.env.PAYMENTS_API_RESOURCE_URI || paymentsApiUrl).replace(/\/+$/, '');

  if (!isSet(orgId) || !isSet(clientId) || !isSet(clientSecret)) {
    console.error('Live walkthrough requires LUMOAUTH_ORG_ID, AGENT_CLIENT_ID, and AGENT_CLIENT_SECRET in .env.');
    console.error('Run `npm run seed`, copy its output into .env, or run `npm run test:check` for offline checks.');
    process.exit(1);
  }

  console.log('Wire Desk — live walkthrough (automated security verification)\n');

  const running = await probeLocalPaymentsApi(paymentsApiUrl);
  assert.ok(running, `Start the Payments API first (\`npm run dev\`) so ${paymentsApiUrl} is reachable.`);

  const signer = createDpopSigner();
  const traceId = crypto.randomBytes(16).toString('hex');
  const spanId = crypto.randomBytes(8).toString('hex');
  const traceparent = `00-${traceId}-${spanId}-01`;
  const apiBase = `${baseUrl}/orgs/${encodeURIComponent(orgId)}/api/v1`;
  const tokenUrl = `${apiBase}/oauth/token`;

  // 1. DPoP-bound client_credentials token for Wire Agent.
  const ccResp = await fetchWithDpopNonceRetry(
    tokenUrl,
    (dpop) => ({
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        DPoP: dpop,
        traceparent,
      },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: clientId,
        client_secret: clientSecret,
      }),
    }),
    signer,
    'POST',
  );
  assert.equal(ccResp.status, 200, `DPoP client_credentials failed (HTTP ${ccResp.status}): ${await ccResp.text()}`);
  const ccBody = await ccResp.json();
  assert.equal(String(ccBody.token_type).toLowerCase(), 'dpop', 'Expected DPoP-bound agent token');
  const agentClaims = decodeJwtPayload(ccBody.access_token);
  assert.equal(agentClaims.cnf?.jkt, signer.thumbprint, 'Token cnf.jkt must match DPoP key thumbprint');
  console.log(`  [ok] Step 1: Obtained DPoP-bound Wire Agent token (cnf.jkt=${signer.thumbprint.slice(0, 12)}...).`);

  // 2. Verify the bound token is rejected when replayed as plain Bearer without a DPoP proof.
  const meUrl = `${apiBase}/agents/me`;
  const replayResp = await fetch(meUrl, {
    headers: { Authorization: `Bearer ${ccBody.access_token}` },
  });
  assert.equal(replayResp.status, 401, `Expected 401 without DPoP proof, got HTTP ${replayResp.status}`);
  console.log('  [ok] Step 2: Replaying the agent token without a DPoP proof returned HTTP 401.');

  // 3. Preflight Ask API checks with W3C traceparent.
  const askUrl = `${apiBase}/agents/ask`;
  const planAskResp = await fetchWithDpopNonceRetry(
    askUrl,
    (dpop) => ({
      method: 'POST',
      headers: {
        Authorization: `DPoP ${ccBody.access_token}`,
        DPoP: dpop,
        'Content-Type': 'application/json',
        traceparent,
      },
      body: JSON.stringify({ action: 'wires:plan', context: { invoice: 'INV-7741', amount: 4500 } }),
    }),
    signer,
    'POST',
    ccBody.access_token,
  );
  assert.equal(planAskResp.status, 200, `Ask API wires:plan failed (HTTP ${planAskResp.status})`);
  assert.equal((await planAskResp.json()).allowed, true, 'Expected wires:plan to be allowed');

  const sendAskResp = await fetchWithDpopNonceRetry(
    askUrl,
    (dpop) => ({
      method: 'POST',
      headers: {
        Authorization: `DPoP ${ccBody.access_token}`,
        DPoP: dpop,
        'Content-Type': 'application/json',
        traceparent,
      },
      body: JSON.stringify({ action: 'payment:transfer', context: { invoice: 'INV-7741', amount: 4500 } }),
    }),
    signer,
    'POST',
    ccBody.access_token,
  );
  assert.equal(sendAskResp.status, 200, `Ask API payment:transfer failed (HTTP ${sendAskResp.status})`);
  assert.equal((await sendAskResp.json()).allowed, false, 'Expected payment:transfer to be denied');
  console.log(`  [ok] Step 3: Ask API allowed wires:plan and denied payment:transfer (trace=${traceId.slice(0, 8)}...).`);

  // 4. Exchange for a DPoP-bound Payments API resource token (RFC 8693 + RFC 8707).
  const exResp = await fetchWithDpopNonceRetry(
    tokenUrl,
    (dpop) => ({
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        DPoP: dpop,
        traceparent,
      },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
        subject_token: ccBody.access_token,
        subject_token_type: 'urn:ietf:params:oauth:token-type:access_token',
        resource: paymentsResourceUri,
        audience: paymentsResourceUri,
      }),
    }),
    signer,
    'POST',
  );
  assert.equal(exResp.status, 200, `Resource token exchange failed (HTTP ${exResp.status}): ${await exResp.text()}`);
  const exBody = await exResp.json();
  const resClaims = decodeJwtPayload(exBody.access_token);
  const auds = Array.isArray(resClaims.aud) ? resClaims.aud : [resClaims.aud];
  assert.ok(auds.includes(paymentsResourceUri), `Expected aud=${paymentsResourceUri}, got ${JSON.stringify(resClaims.aud)}`);
  console.log(`  [ok] Step 4: Minted DPoP-bound Payments API token (aud=${paymentsResourceUri}).`);

  // 5. Call POST /wires with valid DPoP token but NO RFC 9396 approval -> must return 403 + hint.
  const wireUrl = `${paymentsApiUrl}/wires`;
  const unapprovedWireResp = await fetch(wireUrl, {
    method: 'POST',
    headers: {
      Authorization: `DPoP ${exBody.access_token}`,
      DPoP: signer.proof('POST', wireUrl, { accessToken: exBody.access_token }),
      'Content-Type': 'application/json',
      traceparent,
    },
    body: JSON.stringify({
      vendor: 'Bluepeak Supplies',
      amount: '4500.00',
      currency: 'USD',
      invoice: 'INV-7741',
    }),
  });
  assert.equal(
    unapprovedWireResp.status,
    403,
    `Expected HTTP 403 without RFC 9396 approval, got ${unapprovedWireResp.status}`,
  );
  assert.equal(unapprovedWireResp.headers.get('x-trace-id'), traceId, 'Payments API must echo X-Trace-Id');
  const encodedHint = unapprovedWireResp.headers.get('insufficient-authorization-details');
  assert.ok(encodedHint, 'Expected Insufficient-Authorization-Details header on 403 refusal');
  const decodedHint = JSON.parse(Buffer.from(encodedHint, 'base64').toString('utf8'));
  assert.equal(decodedHint.type, 'payment');
  assert.equal(decodedHint.identifier, 'wire:INV-7741');
  assert.ok(decodedHint.datatypes.includes('amount:USD:4500.00'));
  assert.ok(decodedHint.datatypes.includes('recipient:Bluepeak Supplies'));
  console.log('  [ok] Step 5: Payments API verified DPoP and refused unapproved wire with 403 + RFC 9396 hint.');

  // 6. Verify /how-this-works captured the refusal with our trace ID.
  const howBody = await (await fetch(`${paymentsApiUrl}/how-this-works`)).json();
  const matchedEvt = (howBody.recentEvents || []).find((e) => e.trace_id === traceId);
  assert.ok(matchedEvt, `Expected /how-this-works to record trace_id=${traceId}`);
  console.log(`  [ok] Step 6: /how-this-works recorded the refusal event under trace_id=${traceId}.`);

  if (FULL_MODE) {
    console.log('\nRunning interactive Wire Agent walkthrough (--demo-plan) for phone approval...\n');
    const run = spawnSync('python3', [path.join(APP_ROOT, 'agent', 'wire_agent.py'), '--demo-plan'], {
      stdio: 'inherit',
      env: process.env,
    });
    process.exit(run.status ?? 1);
  }

  console.log('\nAutomated security checks passed. Pass `--full` (or run `npm run agent`) to test live phone approval.');
}

(CHECK_MODE ? runCheckMode() : runLiveWalkthrough()).catch((error) => {
  console.error(`\nWalkthrough failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
