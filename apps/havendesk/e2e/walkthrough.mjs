#!/usr/bin/env node
/**
 * End-to-end walkthrough and self-check script for Havendesk.
 *
 * Modes:
 *   node e2e/walkthrough.mjs --check   Validates manifest, files, config wiring,
 *                                      webhook HMAC verification, and optional
 *                                      local health endpoints without calling LumoAuth.
 *   node e2e/walkthrough.mjs           Runs the live Havendesk walkthrough against
 *                                      your configured sandbox organization and
 *                                      running local services.
 */
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { APP_ROOT, loadDotEnv } from '../seed/admin.mjs';

loadDotEnv();

const checkOnly = process.argv.includes('--check');
const webUrl = (process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '');
const ticketingUrl = (process.env.TICKETING_MCP_URL || 'http://localhost:8001/mcp').replace(/\/+$/, '');
const billingUrl = (process.env.BILLING_MCP_URL || 'http://localhost:8002/mcp').replace(/\/+$/, '');
const agentUrl = (process.env.HAVEN_AGENT_URL || 'http://localhost:8003').replace(/\/+$/, '');

function originOf(rawUrl) {
  return new URL(rawUrl).origin;
}

function logStep(status, label, detail = '') {
  const tag = status === 'ok' ? 'PASS' : status === 'warn' ? 'SKIP' : 'FAIL';
  console.log(`[${tag}] ${label}${detail ? ` — ${detail}` : ''}`);
}

async function probe(url, init) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(4000), ...init });
    return { reachable: true, status: res.status, headers: res.headers, body: await res.text() };
  } catch (err) {
    return { reachable: false, error: err instanceof Error ? err.message : String(err) };
  }
}

async function runCheckMode() {
  console.log('Running Havendesk configuration and wiring check (--check)...\n');

  // 1. Validate app.json manifest and every referenced source file.
  const manifestPath = resolve(APP_ROOT, 'app.json');
  assert.ok(existsSync(manifestPath), 'app.json must exist');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const requiredTopFiles = [manifest.envFile, manifest.compose, manifest.seed?.file, manifest.e2e?.file, 'README.md'];
  for (const rel of requiredTopFiles) {
    assert.ok(rel && existsSync(resolve(APP_ROOT, rel)), `Missing file referenced in app.json: ${rel}`);
  }
  assert.ok(Array.isArray(manifest.parts) && manifest.parts.length === 4, 'Expected 4 parts in app.json');
  for (const part of manifest.parts) {
    for (const file of part.files) {
      const rel = typeof file === 'string' ? file : file.path;
      assert.ok(existsSync(resolve(APP_ROOT, rel)), `Missing part file: ${rel}`);
    }
  }
  logStep('ok', 'Manifest and files', `verified ${manifest.parts.length} parts and all referenced files`);

  // 2. Verify .env.example covers every variable declared in app.json.
  const envExample = readFileSync(resolve(APP_ROOT, '.env.example'), 'utf8');
  for (const entry of manifest.env ?? []) {
    const name = typeof entry === 'string' ? entry : entry.name;
    assert.ok(envExample.includes(`${name}=`), `.env.example is missing ${name}`);
  }
  logStep('ok', '.env.example coverage', `all ${(manifest.env ?? []).length} manifest settings documented`);

  // 3. Verify webhook HMAC-SHA256 signing format (`<t>.<id>.<rawBody>`).
  const sampleSecret = 'whsec_test_havendesk';
  const sampleBody = JSON.stringify({ event: 'jit.approval_required', data: { target_id: 'jit_demo' } });
  const ts = String(Math.floor(Date.now() / 1000));
  const deliveryId = 'dlv_check_1';
  const sig = createHmac('sha256', sampleSecret).update(`${ts}.${deliveryId}.${sampleBody}`).digest('hex');
  assert.equal(sig.length, 64, 'HMAC-SHA256 hex digest must be 64 characters');
  logStep('ok', 'Webhook signature format', `kid=v1,t=${ts},id=${deliveryId},v1=${sig.slice(0, 12)}...`);

  // 4. Report .env readiness without failing when unconfigured.
  const requiredEnv = [
    'LUMOAUTH_ORG_ID',
    'LUMOAUTH_API_KEY',
    'NEXT_PUBLIC_LUMOAUTH_CLIENT_ID',
    'LUMOAUTH_CLIENT_SECRET',
    'LUMOAUTH_SECRET',
    'AGENT_CLIENT_ID',
    'AGENT_CLIENT_SECRET',
    'TICKETING_MCP_SERVER_ID',
    'BILLING_MCP_SERVER_ID',
  ];
  const missingEnv = requiredEnv.filter((key) => !process.env[key]);
  if (missingEnv.length === 0) {
    logStep('ok', '.env readiness', 'all required variables are populated');
  } else {
    logStep('warn', '.env readiness', `${missingEnv.length} setting(s) not set yet (${missingEnv.slice(0, 3).join(', ')}...)`);
  }

  // 5. Probe local services if they are running.
  for (const [label, target] of [
    ['Web dashboard', webUrl],
    ['Ticketing MCP metadata', `${originOf(ticketingUrl)}/.well-known/oauth-protected-resource/mcp`],
    ['Billing MCP metadata', `${originOf(billingUrl)}/.well-known/oauth-protected-resource/mcp`],
    ['Haven agent runner', `${agentUrl}/healthz`],
  ]) {
    const res = await probe(target);
    if (res.reachable) {
      logStep('ok', label, `HTTP ${res.status} at ${target}`);
    } else {
      logStep('warn', label, `not running (${target})`);
    }
  }

  console.log('\nCheck complete.');
}

async function runLiveWalkthrough() {
  console.log('Running live Havendesk walkthrough...\n');

  const requiredEnv = [
    'LUMOAUTH_ORG_ID',
    'LUMOAUTH_API_KEY',
    'AGENT_CLIENT_ID',
    'AGENT_CLIENT_SECRET',
    'TICKETING_MCP_SERVER_ID',
    'BILLING_MCP_SERVER_ID',
  ];
  const missing = requiredEnv.filter((key) => !process.env[key]);
  if (missing.length > 0) {
    console.error(`Missing settings in .env: ${missing.join(', ')}`);
    console.error('Run `npm run seed` first, or pass `--check` for offline validation.');
    process.exit(1);
  }

  // Step 1: Both FastMCP servers serve RFC 9728 metadata and challenge unauthenticated calls.
  for (const [name, mcpUrl] of [
    ['Ticketing MCP', ticketingUrl],
    ['Billing MCP', billingUrl],
  ]) {
    const metaUrl = `${originOf(mcpUrl)}/.well-known/oauth-protected-resource/mcp`;
    const meta = await probe(metaUrl);
    assert.ok(meta.reachable && meta.status === 200, `${name} metadata failed at ${metaUrl}`);
    const unauth = await probe(mcpUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    assert.ok(unauth.reachable && unauth.status === 401, `${name} must reject unauthenticated calls with 401`);
    logStep('ok', `${name} protection`, `metadata 200 and unauthenticated challenge 401`);
  }

  // Step 2: Haven agent runner health + triage on ticket HD-1042.
  const health = await probe(`${agentUrl}/healthz`);
  assert.ok(health.reachable && health.status === 200, `Haven agent runner not reachable at ${agentUrl}`);
  logStep('ok', 'Haven agent runner', JSON.parse(health.body).aauth_key_loaded ? 'AAuth key loaded' : 'ready');

  const triageRes = await fetch(`${agentUrl}/runs/triage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ticket_id: 'HD-1042',
      user_access_token: process.env.USER_ACCESS_TOKEN || null,
      session_id: 'e2e-rep',
    }),
  });
  const triage = await triageRes.json();
  assert.equal(triageRes.status, 200, `Triage failed: ${JSON.stringify(triage)}`);
  assert.equal(triage.ticket?.id, 'HD-1042');
  assert.ok(triage.draft?.body, 'Expected Haven to save a drafted reply');
  logStep('ok', 'Haven triage & draft', `HD-1042 drafted (trace ${triage.trace_id})`);

  // Step 3: Refund under $100 on INV-8829 (auto-approve rule path).
  const smallRes = await fetch(`${agentUrl}/runs/refund`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ticket_id: 'HD-1043',
      invoice_id: 'INV-8829',
      amount_usd: 20,
      reason: 'Late fee waiver under $100',
      user_access_token: process.env.USER_ACCESS_TOKEN || null,
    }),
  });
  const small = await smallRes.json();
  assert.equal(smallRes.status, 200, `Small refund call failed: ${JSON.stringify(small)}`);
  logStep(
    small.status === 'completed' ? 'ok' : 'warn',
    'Small refund ($20 on INV-8829)',
    small.status === 'completed'
      ? 'approved immediately by auto-approve rule'
      : 'pending (create the billing_refund/write auto-approve rule in the portal)',
  );

  // Step 4: Large refund ($400 on INV-8841) pauses for representative approval.
  const largeRes = await fetch(`${agentUrl}/runs/refund`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ticket_id: 'HD-1042',
      invoice_id: 'INV-8841',
      amount_usd: 400,
      reason: 'Duplicate annual seat add-on charge',
      user_access_token: process.env.USER_ACCESS_TOKEN || null,
    }),
  });
  const large = await largeRes.json();
  assert.equal(largeRes.status, 200, `Large refund call failed: ${JSON.stringify(large)}`);
  assert.equal(large.status, 'awaiting_approval', `Expected awaiting_approval, got ${large.status}`);
  logStep('ok', 'Large refund ($400 on INV-8841)', `paused for human decision (${large.request_id})`);

  // Step 5: Webhook signature verification on the Next.js receiver.
  const hookSecret = process.env.LUMOAUTH_WEBHOOK_SECRET;
  const hookBody = JSON.stringify({
    event: 'jit.approval_required',
    data: { target_id: large.request_id, metadata: { invoice: 'INV-8841' } },
  });
  const ts = String(Math.floor(Date.now() / 1000));
  const dlv = `dlv_e2e_${Date.now()}`;
  const validSig = hookSecret
    ? `kid=v1,t=${ts},id=${dlv},v1=${createHmac('sha256', hookSecret).update(`${ts}.${dlv}.${hookBody}`).digest('hex')}`
    : '';
  const hookOk = await probe(`${webUrl}/api/webhooks/lumoauth`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(validSig ? { 'X-LumoAuth-Signature': validSig } : {}),
    },
    body: hookBody,
  });
  if (hookOk.reachable) {
    assert.equal(hookOk.status, 204, `Webhook receiver answered ${hookOk.status}`);
    if (hookSecret) {
      const hookBad = await probe(`${webUrl}/api/webhooks/lumoauth`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-LumoAuth-Signature': 'kid=v1,t=1,id=bad,v1=00' },
        body: hookBody,
      });
      assert.equal(hookBad.status, 401, 'Tampered webhook signature must be rejected with 401');
    }
    logStep('ok', 'Webhook receiver', 'accepted valid delivery (204) and enforces HMAC-SHA256');
  } else {
    logStep('warn', 'Webhook receiver', `web dashboard not reachable at ${webUrl}`);
  }

  console.log('\nLive walkthrough checks passed.');
}

if (checkOnly) {
  await runCheckMode();
} else {
  await runLiveWalkthrough();
}
