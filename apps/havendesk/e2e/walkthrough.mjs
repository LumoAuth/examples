#!/usr/bin/env node
/**
 * End-to-end walkthrough and self-check script for Havendesk.
 *
 * Modes:
 *   npm run check      Offline: checks the manifest, the files and .env.example, and
 *                      says which local services answer. It never calls LumoAuth.
 *   npm run test:e2e   Live: signs both people in with a browser and does every step
 *                      of the walkthrough against your organization. It needs a filled
 *                      .env, `npm run dev`, the auto-approve rule, `npm install` and
 *                      `npx playwright install chromium`.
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

  // 3. Report .env readiness without failing when unconfigured.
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

  // 4. Probe local services if they are running.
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

const repEmail = process.env.SUPPORT_REP_EMAIL || 'sam.rivera@havendesk.example';
const leadEmail = process.env.SUPPORT_LEAD_EMAIL || 'lena.ortiz@havendesk.example';
const password = process.env.DEMO_USER_PASSWORD;
// A local model can need minutes for a reply. Without a model, Haven answers in a second or two.
const HAVEN_TIMEOUT_MS = process.env.OPENAI_API_KEY ? 300_000 : 45_000;

/** Signs a person in through the hosted sign-in page and returns the open dashboard. */
async function signIn(browser, email) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  await page.goto(webUrl);
  await page.getByRole('link', { name: 'Sign in with LumoAuth' }).click();

  const cookies = page.getByRole('button', { name: 'Necessary only' });
  if (await cookies.count()) await cookies.first().click();
  await page.locator('input[name=email]').first().fill(email);
  await page.getByRole('button', { name: 'Continue', exact: true }).first().click();

  const passwordField = page.locator('input[name=_password]');
  const usePassword = page.getByRole('button', { name: 'Use password' });
  await passwordField.or(usePassword).first().waitFor();
  if (!(await passwordField.isVisible())) await usePassword.click();
  await passwordField.fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).first().click();

  // The consent page appears the first time only.
  const consent = page.getByRole('button', { name: /^Authorize/ });
  const queue = page.getByRole('heading', { name: 'Open queue' });
  await consent.or(queue).first().waitFor();
  if (await consent.isVisible()) await consent.click();
  await queue.waitFor();
  return page;
}

/** Sends a request from the page, with the session cookie of the person. */
function call(page, path, body) {
  return page.evaluate(
    async ([url, payload]) => {
      const response = await fetch(url, {
        method: payload ? 'POST' : 'GET',
        headers: payload ? { 'Content-Type': 'application/json' } : {},
        body: payload ? JSON.stringify(payload) : undefined,
      });
      return { status: response.status, body: await response.json().catch(() => null) };
    },
    [path, body ?? null],
  );
}

/** Waits for the next message in the banner and returns its text. */
async function bannerText(page, pattern) {
  const banner = page.locator('.hd-banner');
  await banner
    .filter({ hasText: pattern })
    .waitFor({ timeout: HAVEN_TIMEOUT_MS })
    .catch(async () => {
      const shown = (await banner.count()) ? await banner.innerText() : 'nothing';
      throw new Error(`The page should say ${pattern}, but it says: ${shown}`);
    });
  return (await banner.locator('span').first().innerText()).trim();
}

async function openTicket(page, ticketId) {
  await page.getByRole('button', { name: 'Tickets & Haven' }).click();
  await page.locator('.hd-ticket-item', { hasText: ticketId }).click();
}

async function checkRefusalsWithoutSession() {
  for (const [name, mcpUrl] of [
    ['Ticketing MCP', ticketingUrl],
    ['Billing MCP', billingUrl],
  ]) {
    const meta = await probe(`${originOf(mcpUrl)}/.well-known/oauth-protected-resource/mcp`);
    assert.equal(meta.status, 200, `${name} does not answer at ${mcpUrl}. Is \`npm run dev\` running?`);
    const list = { jsonrpc: '2.0', id: 1, method: 'tools/list' };
    const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
    const anonymous = await probe(mcpUrl, { method: 'POST', headers, body: JSON.stringify(list) });
    assert.equal(anonymous.status, 401, `${name} must refuse a call without a token`);
    logStep('ok', `${name} refuses a call without a token`);
    if (mcpUrl === billingUrl) {
      const unsigned = await probe(mcpUrl, {
        method: 'POST',
        headers: { ...headers, Authorization: 'Bearer not-a-token' },
        body: JSON.stringify(list),
      });
      assert.equal(unsigned.status, 401);
      assert.match(unsigned.body, /invalid_signature/);
      logStep('ok', `${name} refuses a call that Haven did not sign`);
    }
  }

  const anonymous = await probe(`${webUrl}/api/haven/triage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: originOf(webUrl) },
    body: JSON.stringify({ ticketId: 'HD-1042' }),
  });
  assert.equal(anonymous.status, 401, 'The dashboard must refuse a person who is not signed in');
  const foreign = await probe(`${webUrl}/api/haven/triage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://attacker.example' },
    body: JSON.stringify({ ticketId: 'HD-1042' }),
  });
  assert.equal(foreign.status, 403, 'The dashboard must refuse a request from another site');
  const hook = await probe(`${webUrl}/api/webhooks/lumoauth`, { method: 'POST', body: '{}' });
  assert.ok([401, 503].includes(hook.status), 'The webhook route must refuse an unsigned delivery');
  logStep('ok', 'The dashboard refuses strangers, other sites and unsigned webhooks');
}

async function checkSignedWebhook() {
  const secret = process.env.LUMOAUTH_WEBHOOK_SECRET;
  if (!secret) {
    logStep('warn', 'Signed webhook', 'LUMOAUTH_WEBHOOK_SECRET is not set');
    return;
  }
  const body = JSON.stringify({ event: 'jit.request.approved', data: { target_id: 'jit_e2e' } });
  const send = (timestamp) => {
    const id = `e2e-${Date.now()}`;
    const v1 = createHmac('sha256', secret).update(`${timestamp}.${id}.${body}`).digest('hex');
    return probe(`${webUrl}/api/webhooks/lumoauth`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-LumoAuth-Signature': `kid=v1,t=${timestamp},id=${id},v1=${v1}`,
        'X-LumoAuth-Delivery': id,
      },
      body,
    });
  };
  const now = Math.floor(Date.now() / 1000);
  assert.equal((await send(now)).status, 204, 'A signed delivery must be accepted');
  assert.equal((await send(now - 3600)).status, 401, 'An old delivery must be refused');
  logStep('ok', 'The webhook route accepts a signed delivery and refuses an old one');
}

async function runLiveWalkthrough() {
  console.log('Running the Havendesk walkthrough against your organization...\n');
  const needed = ['LUMOAUTH_ORG_ID', 'AGENT_CLIENT_ID', 'TICKETING_MCP_SERVER_ID', 'BILLING_MCP_SERVER_ID', 'DEMO_USER_PASSWORD'];
  const missing = needed.filter((name) => !process.env[name]);
  if (missing.length > 0) {
    console.error(`Missing settings in .env: ${missing.join(', ')}`);
    console.error('Run `npm run seed` first, or pass `--check` for the offline check.');
    process.exit(1);
  }
  const { chromium } = await import('playwright').catch(() => {
    console.error('Run `npm install` and `npx playwright install chromium` first.');
    process.exit(1);
  });

  await checkRefusalsWithoutSession();
  await checkSignedWebhook();

  const browser = await chromium.launch();
  try {
    // The representative works a ticket with Haven.
    const rep = await signIn(browser, repEmail);
    logStep('ok', `${repEmail} signed in`);
    assert.equal((await call(rep, '/api/approvals')).status, 403);
    assert.equal((await call(rep, '/api/agents/haven', { action: 'suspend' })).status, 403);
    assert.equal((await call(rep, '/api/audit')).status, 403);
    logStep('ok', 'The representative may not decide refunds, suspend Haven or read the audit log');

    await openTicket(rep, 'HD-1042');
    await rep.getByRole('button', { name: 'Ask Haven to triage & draft' }).click();
    await bannerText(rep, /drafted a reply/);
    const draft = await rep.locator('#haven-draft').inputValue();
    assert.match(draft, /INV-8841/);
    await rep.getByRole('button', { name: 'Accept & post reply' }).click();
    await bannerText(rep, /Reply posted/);
    await rep.locator('.hd-msg-agent', { hasText: 'act=' }).last().waitFor();
    logStep('ok', 'Haven drafted a reply, and the posted reply names the representative and Haven');

    const page = await rep.content();
    assert.doesNotMatch(page, /eyJ[\w-]{10,}\.eyJ/, 'An access token is in the page');
    logStep('ok', 'No token is in the page');

    // Under $100: the auto-approve rule.
    await openTicket(rep, 'HD-1043');
    await rep.getByRole('button', { name: /^Refund \$20/ }).click();
    const small = await bannerText(rep, /INV-8829/);
    assert.match(small, /I refunded \$20\.00.*auto-approve rule/, `Create the auto-approve rule first. Haven said: ${small}`);
    logStep('ok', 'The $20 refund went through the auto-approve rule');

    // From $100: the lead approves.
    const lead = await signIn(browser, leadEmail);
    logStep('ok', `${leadEmail} signed in`);
    const decide = async (ticketId, invoiceId, amount, button) => {
      await openTicket(rep, ticketId);
      await rep.getByRole('button', { name: new RegExp(`^Refund \\$${amount}`) }).click();
      await bannerText(rep, new RegExp(`${invoiceId} waits for a support lead`));
      await lead.getByRole('button', { name: /^Approvals/ }).click();
      await lead.getByRole('button', { name: 'Refresh' }).click();
      const card = lead.locator('.hd-approval-card', { hasText: invoiceId });
      await card.first().waitFor();
      await card.first().getByPlaceholder(/note/i).fill(`Walkthrough ${ticketId}`);
      await card.first().getByRole('button', { name: button }).click();
      return bannerText(rep, new RegExp(`${invoiceId}(?! waits)`));
    };
    assert.match(await decide('HD-1042', 'INV-8841', 400, 'Approve refund'), /I refunded \$400\.00.*second person approved/);
    logStep('ok', 'The $400 refund waited, and Haven issued it after the lead approved');
    assert.match(await decide('HD-1044', 'INV-8855', 450, 'Deny refund'), /did not issue the \$450\.00 refund.*denied/);
    logStep('ok', 'The $450 refund stopped after the lead denied it');

    // The lead suspends Haven and lets it work again.
    await lead.getByRole('button', { name: 'Lead & Audit' }).click();
    await lead.getByRole('button', { name: 'Suspend Haven immediately' }).click();
    await lead.getByPlaceholder('Haven').fill('Haven');
    await lead.getByRole('button', { name: 'Confirm suspension' }).click();
    await bannerText(lead, /Haven is suspended/);
    try {
      await openTicket(rep, 'HD-1045');
      await rep.getByRole('button', { name: 'Ask Haven to triage & draft' }).click();
      await rep.locator('.hd-banner-err').waitFor({ timeout: HAVEN_TIMEOUT_MS });
      logStep('ok', 'A suspended Haven can do nothing', await rep.locator('.hd-banner-err span').first().innerText());
    } finally {
      await lead.getByRole('button', { name: 'Resume Haven' }).click();
      await bannerText(lead, /active again/);
    }
    await rep.getByRole('button', { name: 'Ask Haven to triage & draft' }).click();
    await bannerText(rep, /drafted a reply/);
    logStep('ok', 'Haven works again after the lead resumed it');

    await lead.getByRole('button', { name: 'Refresh' }).click();
    await lead.locator('.hd-audit-row').first().waitFor();
    logStep('ok', 'The audit timeline shows the events of Haven');
  } finally {
    await browser.close();
  }
  console.log('\nThe walkthrough passed.');
}

if (checkOnly) {
  await runCheckMode();
} else {
  await runLiveWalkthrough();
}
