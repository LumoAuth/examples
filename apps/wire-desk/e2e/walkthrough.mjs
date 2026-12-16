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
//                                      With APPROVER_PASSWORD set and Playwright installed it
//                                      goes on with a stand-in for the treasurer's phone (see
//                                      e2e/phone.mjs) and the agent with `--demo-plan`:
//                                        7. approved wire, second run of it, denied wire,
//                                           expired prompt
//                                        8. an approval works for its own wire only, once,
//                                           and not after its task ended
//   node e2e/walkthrough.mjs --full    Runs steps 1-6, then the agent with `--demo-plan`, and
//                                      waits for you to answer on your own phone.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setUpPhone } from './phone.mjs';

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHECK_MODE = process.argv.includes('--check');
const PYTHON = process.env.PYTHON || 'python3';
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

/** Returns the JSON body, or fails with the status and the body of the answer. */
async function jsonOf(resp, expectedStatus, what) {
  const text = await resp.text();
  assert.equal(resp.status, expectedStatus, `${what}: expected HTTP ${expectedStatus}, got ${resp.status}: ${text}`);
  return text ? JSON.parse(text) : {};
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
    'e2e/phone.mjs',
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
    PYTHON,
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
  const ccBody = await jsonOf(ccResp, 200, 'DPoP client_credentials');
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
  const exBody = await jsonOf(exResp, 200, 'Resource token exchange');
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
    console.log('\nRunning the Wire Agent (--demo-plan). Answer both requests on your phone...\n');
    const run = spawnSync(PYTHON, [AGENT, '--demo-plan'], { stdio: 'inherit', env: process.env });
    process.exit(run.status ?? 1);
  }

  const approverEmail = (process.env.APPROVER_EMAIL || '').trim();
  const phone = await setUpPhone({
    baseUrl,
    orgId,
    email: approverEmail,
    password: process.env.APPROVER_PASSWORD || '',
  });
  if (!phone) {
    console.log('\nSteps 1-6 passed. Pass `--full` (or run `npm run agent:demo`) to answer on your own phone.');
    return;
  }
  console.log(`  [ok] Stand-in phone set up for ${approverEmail}.`);
  try {
    await runAgentFlows(phone, paymentsApiUrl);
    await runApprovalRefusals({ phone, apiBase, wireUrl, signer, agentToken: ccBody.access_token, wireToken: exBody.access_token });
  } finally {
    await phone.remove();
  }
  console.log('\nWalkthrough passed.');
}

const AGENT = path.join(APP_ROOT, 'agent', 'wire_agent.py');

/** Runs the agent on one request and returns the steps of its trace by ID. */
async function runAgent(request, answer, extraEnv = {}) {
  const child = spawn(PYTHON, [AGENT, '--demo-plan', '--json', '--request', request], {
    env: { ...process.env, ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => (stdout += chunk));
  child.stderr.on('data', (chunk) => (stderr += chunk));
  const exited = new Promise((resolve) => child.on('close', resolve));
  try {
    await answer();
  } catch (error) {
    child.kill();
    throw new Error(`${error.message}\n${stderr}`);
  }
  assert.equal(await exited, 0, `The agent failed:\n${stderr}`);
  return Object.fromEntries(JSON.parse(stdout).steps.map((step) => [step.id, step]));
}

async function ledgerOf(paymentsApiUrl) {
  return (await (await fetch(`${paymentsApiUrl}/how-this-works`)).json()).ledger;
}

async function runAgentFlows(phone, paymentsApiUrl) {
  const approveBoth = (invoice) => async () => {
    const prompt = await phone.answerPrompt('approve', invoice);
    assert.ok(prompt.action_meta.vendor && prompt.action_meta.amount, 'The prompt must show vendor and amount');
    await phone.answerPermission('approve', invoice);
  };
  const before = (await ledgerOf(paymentsApiUrl)).length;

  const pay = 'Pay Bluepeak Supplies invoice INV-7741 for $4,500.';
  const sent = await runAgent(pay, approveBoth('INV-7741'));
  assert.equal(sent['push-approval'].data.status, 'approved');
  const wireId = sent['send-wire']?.data?.wire_id;
  assert.ok(wireId, `Expected a wire, got ${JSON.stringify(sent['send-wire'])}`);
  console.log(`  [ok] Step 7a: The treasurer approved INV-7741 twice on the phone. Wire ${wireId} was sent.`);

  const again = await runAgent(pay, approveBoth('INV-7741'));
  assert.equal(again['send-wire'].data.wire_id, wireId, 'A paid invoice must not be paid again');
  console.log('  [ok] Step 7b: A second run for INV-7741 sent no second wire.');

  const denied = await runAgent('Pay Contoso Freight invoice INV-7742 for $1,200.', () =>
    phone.answerPrompt('deny', 'INV-7742'),
  );
  assert.equal(denied['cancel-wire']?.data?.decision, 'denied');
  console.log('  [ok] Step 7c: The treasurer denied INV-7742. The graph took `cancel`.');

  console.log('       Step 7d: nobody answers for 60 seconds...');
  const expired = await runAgent('Pay Globex Hosting invoice INV-7743 for $950.', async () => {}, {
    APPROVAL_TIMEOUT_S: '60',
  });
  assert.equal(expired['cancel-wire']?.data?.decision, 'expired');
  console.log('  [ok] Step 7d: The prompt for INV-7743 expired. The graph took `cancel`.');

  const ledger = await ledgerOf(paymentsApiUrl);
  assert.ok(!ledger.some((wire) => ['INV-7742', 'INV-7743'].includes(wire.invoice)), 'A refused wire is in the ledger');
  assert.ok(ledger.length - before <= 1, 'More than one wire was sent');
}

/** Gets one approval for INV-7744 without the agent, and tries to use it for something else. */
async function runApprovalRefusals({ phone, apiBase, wireUrl, signer, agentToken, wireToken }) {
  const api = async (method, apiPath, body, expectedStatus) => {
    const url = `${apiBase}${apiPath}`;
    const resp = await fetchWithDpopNonceRetry(
      url,
      (dpop) => ({
        method,
        headers: { Authorization: `DPoP ${agentToken}`, DPoP: dpop, 'Content-Type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
      signer,
      method,
      agentToken,
    );
    return jsonOf(resp, expectedStatus, `${method} ${apiPath}`);
  };
  const wire = { vendor: 'Acme Paper', amount: '310.00', currency: 'USD', invoice: 'INV-7744' };
  const origin = new URL(process.env.PAYMENTS_API_RESOURCE_URI || wireUrl).origin;
  const task = await api('POST', '/jit/task', { name: 'Walkthrough check', type: 'treasury' }, 201);
  const request = await api(
    'POST',
    '/jit/request',
    {
      task_id: task.task_id,
      authorization_details: {
        type: 'payment',
        actions: ['transfer'],
        identifier: `wire:${wire.invoice}`,
        locations: [`${origin}/wires`],
        datatypes: [`amount:USD:${wire.amount}`, `recipient:${wire.vendor}`, `invoice:${wire.invoice}`],
      },
      justification: 'Walkthrough check of one approval.',
      ttl: 300,
    },
    201,
  );
  await phone.answerPermission('approve', wire.invoice);
  const { access_token: jitToken } = await api('POST', `/jit/request/${request.request_id}/token`, undefined, 200);

  const sendWire = (body, { key, token = wireToken, jit = jitToken } = {}) =>
    fetch(wireUrl, {
      method: 'POST',
      headers: {
        Authorization: `DPoP ${token}`,
        DPoP: signer.proof('POST', wireUrl, { accessToken: token }),
        'Content-Type': 'application/json',
        'X-LumoAuth-Jit-Token': jit,
        ...(key ? { 'Idempotency-Key': key } : {}),
      },
      body: JSON.stringify(body),
    });

  await jsonOf(await sendWire({ ...wire, amount: '3100.00' }), 403, 'A wire with another amount');
  await jsonOf(await sendWire({ ...wire, vendor: 'Acme Paper Two' }), 403, 'A wire to another recipient');
  await jsonOf(await sendWire({ ...wire, invoice: 'INV-7745' }), 403, 'A wire for another invoice');
  await jsonOf(await sendWire(wire, { token: agentToken }), 401, 'A token for another audience');
  console.log('  [ok] Step 8a: The approval was refused for another amount, recipient, invoice, and token.');

  const first = await sendWire(wire, { key: 'walkthrough-1' });
  assert.ok([200, 201].includes(first.status), `Expected the approved wire to be sent, got HTTP ${first.status}`);
  const { wire_id: wireId } = await first.json();
  const second = await jsonOf(await sendWire(wire, { key: 'walkthrough-2' }), 200, 'The same wire with another key');
  assert.equal(second.wire_id, wireId, 'One approval must not send two wires');
  console.log('  [ok] Step 8b: The approved wire was sent once, also with a second Idempotency-Key.');

  await api('POST', `/jit/task/${task.task_id}/complete`, undefined, 200);
  await jsonOf(await sendWire(wire), 401, 'A revoked approval');
  console.log('  [ok] Step 8c: The approval was refused after its task ended.');
}

(CHECK_MODE ? runCheckMode() : runLiveWalkthrough()).catch((error) => {
  console.error(`\nWalkthrough failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
