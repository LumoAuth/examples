#!/usr/bin/env node
/**
 * End-to-end walkthrough and self-check script for Concierge.
 *
 * Modes:
 *   npm run check      Offline: checks the manifest, the files, .env.example and the two
 *                      sample services, and says which parts answer. It never calls LumoAuth.
 *   npm run test:e2e   Live: does every step of the walkthrough in a browser against your
 *                      organization. It unlinks the two accounts of the demo person first.
 *                      It needs a filled .env, `npm run dev`, the HTTPS tunnel to the sample
 *                      services, `npm install` and `npx playwright install chromium`.
 *                      E2E_BROWSER=firefox or E2E_BROWSER=webkit runs it in another browser.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { APP_ROOT, loadDotEnv } from '../seed/admin.mjs';

loadDotEnv();

const checkOnly = process.argv.includes('--check');
const webUrl = (process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '');
const agentUrl = (process.env.CONCIERGE_AGENT_URL || 'http://localhost:4101').replace(/\/+$/, '');
const mcpUrl = (process.env.TRAVEL_MCP_URL || 'http://localhost:4102/mcp').replace(/\/+$/, '');
const calendarUrl = (process.env.CALENDAR_API_URL || 'http://localhost:4103').replace(/\/+$/, '');
const travelUrl = (process.env.TRAVEL_API_URL || 'http://localhost:4104').replace(/\/+$/, '');

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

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

/**
 * Links an account at the sample calendar the way LumoAuth does it (authorization code with
 * PKCE), uses the tokens, and checks what the service refuses.
 */
async function checkSampleServices() {
  const callback = 'https://lumoauth.example/account/connections/1/callback';
  // A copy in a temporary folder, so that the tokens of your own links stay as they are.
  const folder = mkdtempSync(join(tmpdir(), 'concierge-'));
  cpSync(resolve(APP_ROOT, 'mock-services/server.mjs'), join(folder, 'server.mjs'));
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: folder,
    env: {
      PATH: process.env.PATH,
      LUMOAUTH_URL: 'https://lumoauth.example',
      CALENDAR_PORT: '14103',
      TRAVEL_PORT: '14104',
    },
    // Errors only, such as a port that is in use.
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  const base = 'http://127.0.0.1:14103';
  const client = { client_id: 'northwind-calendar-client', client_secret: 'northwind-calendar-secret' };
  const post = (path, form) =>
    fetch(`${base}${path}`, { method: 'POST', redirect: 'manual', body: new URLSearchParams(form) });

  try {
    for (let i = 0; i < 40 && !(await probe(`${base}/healthz`)).reachable; i += 1) await sleep(100);

    const verifier = randomBytes(32).toString('base64url');
    const consent = {
      client_id: client.client_id,
      redirect_uri: callback,
      response_type: 'code',
      scope: 'calendar:read calendar:write',
      state: 'check',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
      subject: 'jordan.patel@northwind-labs.example',
      decision: 'allow',
    };
    const foreign = await post('/oauth/authorize', { ...consent, redirect_uri: 'https://attacker.example/callback' });
    assert.equal(foreign.status, 400, 'The calendar must refuse a foreign redirect address');

    const allowed = await post('/oauth/authorize', consent);
    assert.equal(allowed.status, 302, 'The calendar must send the browser back with a code');
    const code = new URL(allowed.headers.get('location')).searchParams.get('code');
    const exchange = { ...client, grant_type: 'authorization_code', code, redirect_uri: callback };
    assert.equal((await post('/oauth/token', { ...exchange, code_verifier: 'wrong' })).status, 400);

    const second = new URL((await post('/oauth/authorize', consent)).headers.get('location')).searchParams.get('code');
    const issued = await post('/oauth/token', { ...exchange, code: second, code_verifier: verifier });
    assert.equal(issued.status, 200, 'The calendar must exchange the code for tokens');
    const tokens = await issued.json();

    const refresh = { ...client, grant_type: 'refresh_token', refresh_token: tokens.refresh_token };
    const refreshed = await (await post('/oauth/token', refresh)).json();
    assert.ok(refreshed.access_token, 'The calendar must refresh a token');
    assert.equal((await post('/oauth/token', refresh)).status, 400, 'A refresh token must work once');

    const read = () => probe(`${base}/v1/events`, { headers: { Authorization: `Bearer ${refreshed.access_token}` } });
    assert.equal((await read()).status, 200);
    await post('/oauth/revoke', { ...client, token: refreshed.access_token });
    assert.equal((await read()).status, 401, 'A revoked token must stop working');
    logStep('ok', 'Sample services', 'PKCE, redirect address, one-time refresh token and revocation');
  } finally {
    child.kill('SIGTERM');
    rmSync(folder, { recursive: true, force: true });
  }
}

async function runCheckMode() {
  console.log('Running Concierge configuration and wiring check (--check)...\n');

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

  // 3. Run the two sample services on their own ports.
  await checkSampleServices();

  // 4. Report .env readiness without failing when unconfigured.
  const requiredEnv = [
    'LUMOAUTH_ORG_ID',
    'LUMOAUTH_API_KEY',
    'NEXT_PUBLIC_LUMOAUTH_CLIENT_ID',
    'LUMOAUTH_CLIENT_SECRET',
    'LUMOAUTH_SECRET',
    'LUMOAUTH_AGENT_CLIENT_ID',
    'LUMOAUTH_AGENT_CLIENT_SECRET',
    'TRAVEL_MCP_SERVER_ID',
    'CALENDAR_CONNECTION_ID',
    'TRAVEL_CONNECTION_ID',
  ];
  const missingEnv = requiredEnv.filter((key) => !process.env[key]);
  if (missingEnv.length === 0) {
    logStep('ok', '.env readiness', 'all required variables are populated');
  } else {
    logStep(
      'warn',
      '.env readiness',
      `${missingEnv.length} setting(s) not set yet (${missingEnv.slice(0, 3).join(', ')}...)`,
    );
  }

  // 5. Probe local services if they are running.
  for (const [label, target] of [
    ['App', webUrl],
    ['Agent', `${agentUrl}/healthz`],
    ['Travel tools', `${originOf(mcpUrl)}/.well-known/oauth-protected-resource/mcp`],
    ['Northwind Calendar', `${calendarUrl}/healthz`],
    ['Globex Travel', `${travelUrl}/healthz`],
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

const email = process.env.DEMO_USER_EMAIL || 'jordan.patel@northwind-labs.example';
const password = process.env.DEMO_USER_PASSWORD;
const lumoUrl = (process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
// A local model can need minutes for an answer. Without a model it takes a second or two.
const ANSWER_TIMEOUT_MS = process.env.OPENAI_API_KEY ? 600_000 : 45_000;

/** Types the email address and the password on the hosted sign-in page. */
async function fillSignIn(page) {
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
}

/** Signs the person in to Concierge. LumoAuth asks for the consent the first time only. */
async function signInToApp(page) {
  await page.goto(webUrl);
  await page.getByRole('link', { name: 'Sign in' }).click();
  await fillSignIn(page);
  const consent = page.getByRole('button', { name: /^Authorize/ });
  const chat = page.getByLabel('Message to Concierge');
  await consent.or(chat).first().waitFor();
  if (await consent.isVisible()) await consent.click();
  await chat.waitFor();
  // Before its scripts run, the page ignores what somebody types.
  await page.waitForLoadState('networkidle');
}

/** Sends a message in the chat and returns the new answer. */
async function ask(page, text) {
  const answers = page.locator('.cg-bubble-assistant');
  const before = await answers.count();
  await page.getByLabel('Message to Concierge').fill(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await answers.nth(before).waitFor({ timeout: ANSWER_TIMEOUT_MS });
  return (await answers.nth(before).innerText()).trim();
}

/** Asks for the calendar and counts the flights in it. Earlier runs leave theirs there. */
async function flightsInCalendar(page) {
  const answer = await ask(page, 'What is in my calendar on Friday?');
  assert.match(answer, /standup/, `Concierge must read the calendar: ${answer}`);
  return answer.split('\n').filter((line) => line.startsWith('Flight TP-204')).length;
}

async function openAccountPage(page, path) {
  await page.goto(`${lumoUrl}${path}`);
  await page.waitForLoadState('networkidle');
}

/** The card of one service. Its heading starts with the name, then the state. */
const accountCard = (page, name) => page.getByRole('article', { name: new RegExp(`^${name}`) });

/** Unlinks the account, also one that needs to be linked again. */
async function unlink(page, name) {
  await openAccountPage(page, '/account/connections');
  const card = accountCard(page, name);
  if ((await card.getByRole('button', { name: 'Unlink' }).count()) === 0) return;
  await card.getByRole('button', { name: 'Unlink' }).click();
  await page.getByRole('button', { name: 'Confirm' }).click();
  await card.getByRole('button', { name: 'Link account' }).waitFor();
}

/** Links one account, with Concierge as the agent that may use it. */
async function link(page, name, decision) {
  await openAccountPage(page, '/account/connections');
  const card = accountCard(page, name);
  await card.locator('input[type=checkbox]').first().check();
  await card.getByRole('button', { name: 'Link account' }).click();
  await page.getByRole('heading', { name: `Link ${name}` }).waitFor();
  await page.getByRole('button', { name: decision }).click();
  await page.waitForURL((url) => url.origin === new URL(lumoUrl).origin);
  await page.waitForLoadState('networkidle');
}

/** Answers the request of Concierge on the LumoAuth page "AI agents acting for you". */
async function decide(page, details, button) {
  await openAccountPage(page, '/account/my-agents');
  const request = page.locator('article', { hasText: 'asks to act for you' }).filter({ hasText: details }).first();
  await request.getByRole('button', { name: button, exact: true }).click();
  await page.waitForLoadState('networkidle');
}

async function runLiveWalkthrough() {
  console.log('Running the live Concierge walkthrough...\n');
  const missing = ['LUMOAUTH_ORG_ID', 'LUMOAUTH_AGENT_CLIENT_ID', 'DEMO_USER_PASSWORD', 'CALENDAR_CONNECTION_ID', 'TRAVEL_CONNECTION_ID'].filter(
    (key) => !process.env[key],
  );
  if (missing.length > 0) {
    console.error(`Missing settings in .env: ${missing.join(', ')}`);
    console.error('README.md shows where they come from. `npm run check` works without them.');
    process.exit(1);
  }
  const playwright = await import('playwright');
  const browserName = process.env.E2E_BROWSER || 'chromium';
  if (!['chromium', 'firefox', 'webkit'].includes(browserName)) {
    console.error('E2E_BROWSER must be chromium, firefox or webkit.');
    process.exit(1);
  }

  // 1. The travel tools say who protects them, and refuse a call without a token.
  const metadata = await probe(`${originOf(mcpUrl)}/.well-known/oauth-protected-resource/mcp`);
  assert.equal(metadata.status, 200, 'The travel tools do not answer. Is `npm run dev` running?');
  const call = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  const json = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
  assert.equal((await probe(mcpUrl, { method: 'POST', headers: json, body: call })).status, 401);
  // The app refuses a message without a session, and one that another site sends.
  const message = { method: 'POST', body: JSON.stringify({ message: 'Hi' }) };
  const chatUrl = `${webUrl}/api/concierge/chat`;
  assert.equal((await probe(chatUrl, { ...message, headers: { ...json, 'Sec-Fetch-Site': 'same-origin' } })).status, 401);
  assert.equal((await probe(chatUrl, { ...message, headers: { ...json, Origin: 'https://attacker.example' } })).status, 403);
  logStep('ok', 'Refusals', 'no token, no session, and a request from another site');

  const browser = await playwright[browserName].launch();
  console.log(`Browser: ${browserName}`);
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    context.setDefaultTimeout(20_000);
    const page = await context.newPage();
    const account = await context.newPage();
    const leaked = [];
    page.on('response', async (response) => {
      if (!response.url().startsWith(webUrl)) return;
      if (/eyJ[\w-]+\.eyJ/.test(await response.text().catch(() => ''))) leaked.push(response.url());
    });

    // 2. Sign-in.
    await signInToApp(page);
    logStep('ok', 'Sign-in', email);

    // 3. Without linked accounts, Concierge can do nothing.
    await unlink(account, 'Northwind Calendar');
    await unlink(account, 'Globex Travel');
    await ask(page, 'What is in my calendar on Friday?');
    const hint = page.getByRole('link', { name: 'Accounts agents can use' });
    assert.ok(await hint.count(), 'Concierge must point to the page that links accounts');
    logStep('ok', 'No linked account', 'LumoAuth gives no token, and Concierge says what to do');

    // 4. Link both accounts. A "no" at the outside service links nothing.
    await link(account, 'Northwind Calendar', 'Deny');
    assert.ok(
      await accountCard(account, 'Northwind Calendar').getByRole('button', { name: 'Link account' }).count(),
      'Nothing may be linked after a no',
    );
    await link(account, 'Northwind Calendar', 'Allow access');
    await link(account, 'Globex Travel', 'Allow access');
    logStep('ok', 'Linked accounts', 'Northwind Calendar and Globex Travel, after a refused first try');

    // 5. A booking waits for the person, also when somebody asks twice.
    const before = await flightsInCalendar(page);
    const lisbon = page.locator('[data-booking]', { hasText: 'TP-204' }).first();
    const request = 'Book flight TP-204 to Lisbon on Friday and put it in my calendar.';
    await ask(page, request);
    await lisbon.getByText('Waiting for you').waitFor();
    await ask(page, request);
    assert.equal(await page.locator('[data-booking]').count(), 1, 'The same request must not wait twice');
    assert.equal(await flightsInCalendar(page), before, 'Nothing may be booked yet');
    logStep('ok', 'Booking waits', '640 USD for TP-204');

    // 6. The person allows it.
    await decide(account, /TP-204 BOS-LIS .* 640 USD/, 'Allow');
    await lisbon.getByText('Booked', { exact: true }).waitFor();
    assert.equal(await flightsInCalendar(page), before + 1, 'The flight must be in the calendar');
    logStep('ok', 'Allowed', 'TP-204 is booked and in the calendar');

    // 7. The person refuses the next one.
    const zurich = page.locator('[data-booking]', { hasText: 'AC-441' }).first();
    await ask(page, 'Book flight AC-441 to Zurich on Friday.');
    await zurich.getByText('Waiting for you').waitFor();
    await decide(account, /AC-441 BOS-ZRH .* 1280 USD/, 'Refuse');
    await zurich.getByText('Refused', { exact: true }).waitFor();
    logStep('ok', 'Refused', 'AC-441 for 1280 USD is not booked');

    // 8. The claims in the panel name the person and the agent.
    const exchange = page.locator('li', { hasText: 'LumoAuth gave Concierge a token to act for you' }).first();
    await exchange.getByText('Show the claims').click();
    await exchange.getByText(`agent_${process.env.LUMOAUTH_AGENT_CLIENT_ID}`).first().waitFor();
    assert.deepEqual(leaked, [], 'No token may reach the page');
    logStep('ok', 'Delegated token', 'sub is the person, act.sub is Concierge, and no token is in the page');

    // 9. The person ends the access of Concierge.
    await openAccountPage(account, '/account/my-agents');
    await account.getByRole('button', { name: 'Revoke' }).first().click();
    await account.getByRole('button', { name: 'Confirm' }).click();
    await account.waitForLoadState('networkidle');
    const after = await ask(page, 'What is in my calendar on Friday?');
    assert.doesNotMatch(after, /standup/, 'Concierge must not read the calendar after the access ended');
    logStep('ok', 'Access ended', after.split('\n')[0]);
  } finally {
    await browser.close();
  }
  console.log('\nThe walkthrough passed.');
}

await (checkOnly ? runCheckMode() : runLiveWalkthrough());
