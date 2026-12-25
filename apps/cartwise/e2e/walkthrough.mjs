#!/usr/bin/env node
// End-to-end walkthrough verification for Cartwise.
//
// Modes:
//   node e2e/walkthrough.mjs --check   Offline/local check: validates env files,
//                                      syntax, personal-agent crypto self-test,
//                                      and local shop-api HTTP routes.
//   node e2e/walkthrough.mjs           The whole walkthrough against your
//                                      organization: seed, discovery, signed-out
//                                      shopping, both sign-in methods in a browser,
//                                      orders, refusals, and the end of access.
//
// The live mode needs `npm install` and `npx playwright install chromium`. The
// parts with an agent also need LUMOAUTH_AGENT_CLIENT_ID (with the agent's public files
// hosted there) and CARTWISE_CUSTOMER_PASSWORD. Without them, the test runs the
// discovery checks only and says which parts it skipped.

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import net from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dpopProof, generateEs256Key, importPrivateJwk, sessionJwt } from '../personal-agent/src/jose.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CHECK_ONLY = process.argv.includes('--check');

function loadDotEnv(filePath = resolve(ROOT, '.env')) {
  if (!existsSync(filePath)) return false;
  for (const rawLine of readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    if (!key || (process.env[key] !== undefined && process.env[key] !== '')) continue;
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
  return true;
}

loadDotEnv();

let failures = 0;
let skipped = 0;
function skip(label, detail) {
  skipped += 1;
  console.log(`skip  ${label} — ${detail}`);
}
function expect(condition, label, detail = '') {
  if (condition) pass(label);
  else fail(label, detail);
}
function pass(label, detail = '') {
  console.log(`ok    ${label}${detail ? ` — ${detail}` : ''}`);
}
function fail(label, detail = '') {
  failures += 1;
  console.error(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`);
}

function getFreePort() {
  return new Promise((resolvePort, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolvePort(port));
    });
    srv.on('error', reject);
  });
}

async function waitForHealth(baseUrl, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/healthz`);
      if (res.ok) return res.json();
    } catch {
      // Server still starting.
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  return null;
}

async function startTempShopApi(extraEnv = {}) {
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['src/server.mjs'], {
    cwd: resolve(ROOT, 'shop-api'),
    env: {
      ...process.env,
      PORT: String(port),
      PUBLIC_ORIGIN: baseUrl,
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => {
    stderr += chunk.toString();
  });
  const health = await waitForHealth(baseUrl);
  if (!health) {
    child.kill('SIGTERM');
    throw new Error(`shop-api did not become healthy on ${baseUrl}: ${stderr.trim()}`);
  }
  return {
    baseUrl,
    health,
    stop() {
      child.kill('SIGTERM');
    },
  };
}

// ---------------------------------------------------------------------------
// Live walkthrough
// ---------------------------------------------------------------------------

const agentProcesses = new Set();

/** Start one command of the personal agent. `done` resolves when it ends. */
function startAgent(args) {
  const child = spawn(process.execPath, [resolve(ROOT, 'personal-agent/src/agent.mjs'), ...args], {
    cwd: ROOT,
    env: process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  agentProcesses.add(child);
  const run = { output: '', done: null };
  child.stdout.on('data', (chunk) => (run.output += chunk));
  child.stderr.on('data', (chunk) => (run.output += chunk));
  run.done = new Promise((resolveRun) => child.on('close', (code) => {
    agentProcesses.delete(child);
    resolveRun({ code, output: run.output });
  }));
  run.waitFor = async (pattern, timeoutMs = 20_000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const match = run.output.match(pattern);
      if (match) return match;
      await new Promise((r) => setTimeout(r, 100));
    }
    child.kill('SIGTERM');
    throw new Error(`agent ${args[0]} never printed ${pattern}:\n${run.output}`);
  };
  return run;
}

const agent = (...args) => startAgent([...args, '--quiet']).done;

/** Fill in LumoAuth's hosted sign-in page as the test customer. */
async function signInAsCustomer(page) {
  const cookieBanner = page.getByRole('button', { name: 'Necessary only' });
  if (await cookieBanner.isVisible().catch(() => false)) await cookieBanner.click();
  await page.locator('input[name=email]').first().fill(process.env.CARTWISE_CUSTOMER_EMAIL || 'maya.chen@example.com');
  await page.getByRole('button', { name: 'Continue', exact: true }).first().click();
  const password = page.locator('input[name=_password]');
  const usePassword = page.getByRole('button', { name: 'Use password' });
  await password.or(usePassword).filter({ visible: true }).first().waitFor();
  if (!(await password.isVisible())) await usePassword.click();
  await password.fill(process.env.CARTWISE_CUSTOMER_PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).first().click();
}

/** Open the agent's sign-in link, sign in, and press one button of the consent page. */
async function directSignIn(browser, scope, button) {
  const run = startAgent(['sign-in', '--scope', scope, '--quiet']);
  const [link] = await run.waitFor(/https:\/\/\S+response_type=code\S+/);
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(link);
  await signInAsCustomer(page);
  await page.getByRole('button', { name: button, exact: true }).click();
  await page.waitForURL(/^http:\/\/127\.0\.0\.1:/);
  await context.close();
  return run.done;
}

async function deviceSignIn(browser, scope) {
  const run = startAgent(['sign-in', '--device', '--scope', scope, '--quiet']);
  const [, address] = await run.waitFor(/Open: (\S+)/);
  const [, code] = await run.waitFor(/Code: (\S+)/);
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(address);
  await page.locator('input[name=user_code]').fill(code);
  await page.locator('form:has(input[name=user_code])').getByRole('button', { name: 'Continue' }).click();
  await signInAsCustomer(page);
  await page.getByRole('button', { name: 'Authorize', exact: true }).click();
  await page.getByText('Device authorized').first().waitFor();
  await context.close();
  return run.done;
}

async function checkDiscovery(shopUrl) {
  const domain = process.env.COMPANY_DOMAIN.trim().toLowerCase();
  const poppyRes = await fetch(`${shopUrl}/.well-known/poppy.json`, { redirect: 'manual' });
  const poppy = poppyRes.status === 200 ? await poppyRes.json() : null;
  expect(
    poppy?.organization?.domain?.toLowerCase() === domain &&
      poppy.auth?.scopes?.['orders:read'] &&
      poppy.auth?.scopes?.['orders:write'],
    'poppy.json names the Company domain and both order scopes',
    `status=${poppyRes.status}`,
  );

  const prmRes = await fetch(`${shopUrl}/.well-known/oauth-protected-resource`, { redirect: 'manual' });
  const prm = prmRes.status === 200 ? await prmRes.json() : null;
  const issuer = prm?.authorization_servers?.[0];
  expect(prm?.resource === `https://${domain}` && issuer, 'oauth-protected-resource names the issuer', `status=${prmRes.status}`);

  if (issuer) {
    const at = new URL(issuer);
    const metaRes = await fetch(
      `${at.origin}/.well-known/oauth-authorization-server${at.pathname === '/' ? '' : at.pathname}`,
    );
    const meta = metaRes.status === 200 ? await metaRes.json() : null;
    expect(
      (meta?.protected_resources ?? []).includes(`https://${domain}`),
      'The issuer metadata confirms the Company domain',
      `status=${metaRes.status}`,
    );
  }

  const refused = await fetch(`${shopUrl}/api/orders`, { headers: { 'Poppy-Version': '1.0' } });
  const body = await refused.json().catch(() => null);
  expect(
    refused.status === 400 && body?.error === 'invalid_session',
    'A request without a Session is refused with 400 invalid_session',
    `status=${refused.status} body=${JSON.stringify(body)}`,
  );
}

/** The reason why the agent parts cannot run, or null. */
async function agentProblem() {
  const clientId = process.env.LUMOAUTH_AGENT_CLIENT_ID;
  if (!clientId) return 'LUMOAUTH_AGENT_CLIENT_ID is empty. Run keygen and host agent.json and jwks.json at a public HTTPS address.';
  if (!process.env.CARTWISE_CUSTOMER_PASSWORD) return 'CARTWISE_CUSTOMER_PASSWORD is empty. The seed script prints it once.';
  const local = resolve(ROOT, 'personal-agent', process.env.AGENT_STATE_DIR || '.cartwise-agent', 'public/jwks.json');
  if (!existsSync(local)) return 'the agent has no keys yet. Run `npm run agent -- keygen`.';
  try {
    const hosted = await (await fetch(new URL('jwks.json', clientId))).json();
    if (JSON.stringify(hosted) !== JSON.stringify(JSON.parse(readFileSync(local, 'utf8')))) {
      return `${new URL('jwks.json', clientId)} is not the key file that keygen wrote.`;
    }
  } catch (error) {
    return `${new URL('jwks.json', clientId)} could not be read: ${error.message}`;
  }
  return null;
}

async function checkAgentWalkthrough(shopUrl, browser) {
  const local = ['--insecure-local'];
  const signedIn = /signed in · DPoP/;

  let run = await agent('discover', process.env.COMPANY_DOMAIN, '--insecure-local', shopUrl);
  expect(run.code === 0 && /Direct Sign-In \(PKCE\), Device Sign-In/.test(run.output), 'discover finds both sign-in methods', run.output);
  await agent('sign-out');
  await agent('new-session');

  // Signed out.
  run = await agent('catalog', ...local);
  expect(/HTTP 200 \(signed out\)/.test(run.output), 'catalog works signed out', run.output);
  run = await agent('cart-add', 'ethiopia-yirgacheffe-340g', '--qty', '2', ...local);
  expect(/"subtotal_usd": 42/.test(run.output), 'cart-add keeps two bags in the Session cart', run.output);
  run = await agent('tasks', ...local);
  expect(/supported_tasks/.test(run.output), 'tasks lists what the shop supports', run.output);
  run = await agent('tasks', '--hosted', ...local);
  expect(/Close an account/.test(run.output), 'tasks --hosted lists the excluded tasks from LumoAuth', run.output);
  run = await agent('orders', ...local);
  expect(/HTTP 401 \(signed out\)/.test(run.output), 'orders without sign-in answers 401', run.output);

  // The customer says no.
  run = await directSignIn(browser, 'orders:read orders:write', 'Cancel and go back');
  expect(/declined consent/.test(run.output), 'The agent gets nothing when the customer cancels', run.output);

  // The customer allows reading only.
  run = await directSignIn(browser, 'orders:read', 'Connect');
  expect(/Signed in \(DPoP\)\. Granted scopes: orders:read$/m.test(run.output), 'Direct Sign-In gives a DPoP-bound token for orders:read', run.output);
  run = await agent('order', ...local);
  expect(/HTTP 403/.test(run.output), 'order without orders:write answers 403', run.output);

  // The customer allows both.
  run = await directSignIn(browser, 'orders:read orders:write', 'Connect');
  expect(/Granted scopes: orders:read orders:write/.test(run.output), 'Direct Sign-In gives both order scopes', run.output);
  run = await agent('orders', ...local);
  expect(/HTTP 200/.test(run.output) && signedIn.test(run.output) && /ord_cw_1042/.test(run.output), 'orders lists the past orders of the customer', run.output);
  run = await agent('order', ...local);
  expect(/HTTP 201/.test(run.output) && /"total_usd": 42/.test(run.output), 'order buys the cart from before the sign-in', run.output);
  run = await agent('order', 'ethiopia-yirgacheffe-340g', '--qty', '50', ...local);
  expect(/HTTP 400/.test(run.output), 'order refuses a quantity of 50', run.output);

  // A copied token is useless without the agent's DPoP key: sign the proof with another key.
  const stateDir = resolve(ROOT, 'personal-agent', process.env.AGENT_STATE_DIR || '.cartwise-agent');
  const read = (name) => JSON.parse(readFileSync(resolve(stateDir, name), 'utf8'));
  const domain = process.env.COMPANY_DOMAIN.trim().toLowerCase();
  const copied = read('tokens.json')[domain].access[''].token;
  const record = read('state.json').companies[domain];
  const ordersRequest = { method: 'GET', url: `${shopUrl}/api/orders`, accessToken: copied };
  const theft = await fetch(ordersRequest.url, {
    headers: {
      'Poppy-Version': '1.0',
      'Poppy-Session': sessionJwt({
        ...ordersRequest,
        clientId: process.env.LUMOAUTH_AGENT_CLIENT_ID,
        audience: record.identifier,
        sid: record.sid,
        userId: record.userId,
        delegatedKey: importPrivateJwk(record.delegated.key),
        delegationJwt: record.delegated.delegation,
      }),
      Authorization: `DPoP ${copied}`,
      DPoP: dpopProof({ ...ordersRequest, key: generateEs256Key() }),
    },
  });
  expect(theft.status === 401, 'A copied access token with a DPoP proof from another key is refused', `status=${theft.status} ${await theft.text()}`);

  // The dashboard, and the end of a Session.
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(`${shopUrl}/how-this-works`);
  await page.getByText('Verified signed-in Poppy request (DPoP)').first().waitFor();
  expect(!(await page.content()).includes(copied), 'The dashboard shows no raw access token');
  const csrf = await fetch(`${shopUrl}/api/how-this-works/sessions/end`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://other-site.example.com' },
    body: JSON.stringify({ clientId: 'x', sid: 'x' }),
  });
  expect(csrf.status === 403, 'Another website cannot end a Session', `status=${csrf.status}`);
  const row = page.locator('#sessions-root .step').filter({ has: page.getByRole('button', { name: 'End session in LumoAuth' }) }).first();
  await row.getByRole('button', { name: 'End session in LumoAuth' }).click();
  await page.getByText('Ended Poppy Session from shop dashboard').first().waitFor();
  run = await agent('orders', ...local);
  expect(
    /Session ended\. Starting a new Session/.test(run.output) && /HTTP 200/.test(run.output),
    'After the end of the Session, the agent starts a new one and is still signed in',
    run.output,
  );

  // The customer joins a browser to the Session.
  run = await agent('browse', ...local);
  expect(/Joined browser \(signed out\)/.test(run.output), 'browse joins signed out without poppy:browser-sign-in', run.output);

  // The customer removes the agent.
  const base = process.env.LUMOAUTH_CUSTOM_DOMAIN
    ? `https://${process.env.LUMOAUTH_CUSTOM_DOMAIN}/account/consents`
    : `${(process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '')}/account/consents?orgId=${process.env.LUMOAUTH_ORG_ID}`;
  const removeAccess = async () => {
    const account = await (await browser.newContext()).newPage();
    await account.goto(base);
    await signInAsCustomer(account);
    await account.getByRole('button', { name: 'Remove access' }).first().click();
    await account.getByRole('button', { name: 'Confirm', exact: true }).click();
    await account.getByText('No apps have access').waitFor();
    await account.context().close();
  };
  await removeAccess();
  run = await agent('orders', ...local);
  expect(
    /401 invalid_token/.test(run.output) && /Access was revoked by the customer/.test(run.output),
    'After "Remove access", the shop refuses the agent and the refresh token is dead',
    run.output,
  );
  run = await agent('orders', ...local);
  expect(/HTTP 401 \(signed out\)/.test(run.output), 'The agent has deleted its tokens', run.output);

  // Device Sign-In, with the browser join signed in.
  run = await deviceSignIn(browser, 'orders:read orders:write poppy:browser-sign-in');
  expect(/Signed in \(DPoP\)/.test(run.output), 'Device Sign-In gives a DPoP-bound token', run.output);
  run = await agent('browse', ...local);
  expect(/Joined browser \(signed in\)/.test(run.output) && /ord_cw_1042/.test(run.output), 'browse shows the orders page signed in', run.output);
  await agent('sign-out');
  run = await agent('orders', ...local);
  expect(/HTTP 401 \(signed out\)/.test(run.output), 'sign-out ends the access', run.output);
  await context.close();
}

async function runLiveWalkthrough() {
  const required = ['LUMOAUTH_CLIENT_ID', 'LUMOAUTH_CLIENT_SECRET', 'COMPANY_DOMAIN'];
  if (!process.env.LUMOAUTH_CUSTOM_DOMAIN) required.unshift('LUMOAUTH_ORG_ID');
  const missing = required.filter((key) => !process.env[key]);
  if (missing.length > 0) {
    fail('Live configuration', `Missing ${missing.join(', ')} in .env. Run \`npm run seed\` first.`);
    return;
  }

  if (process.env.LUMOAUTH_API_KEY) {
    const seed = spawnSync(process.execPath, [resolve(ROOT, 'seed/seed.mjs')], { encoding: 'utf8', env: process.env });
    expect(
      seed.status === 0 && (seed.stdout.match(/already exists/g) ?? []).length === 2,
      'Another seed run creates nothing',
      seed.stdout + seed.stderr,
    );
  } else {
    skip('Seed', 'LUMOAUTH_API_KEY is empty');
  }

  let tempServer = null;
  let browser = null;
  try {
    let shopUrl = existingShopUrl || (process.env.PUBLIC_ORIGIN || `http://localhost:${process.env.PORT || 8787}`).replace(/\/+$/, '');
    if (!(await waitForHealth(shopUrl, 1000))) {
      if (!hasShopDeps) throw new Error('The shop is not running. Run `npm run install:all`, then `npm run dev`.');
      tempServer = await startTempShopApi();
      shopUrl = tempServer.baseUrl;
    }
    await checkDiscovery(shopUrl);

    const problem = await agentProblem();
    if (problem) {
      skip('Shopping with the personal agent', problem);
      return;
    }
    const { chromium } = await import('playwright').catch(() => {
      throw new Error('Run `npm install` and `npx playwright install chromium` first.');
    });
    browser = await chromium.launch();
    await checkAgentWalkthrough(shopUrl, browser);
  } catch (error) {
    fail('Live walkthrough', error.message);
  } finally {
    await browser?.close();
    for (const child of agentProcesses) child.kill('SIGTERM');
    tempServer?.stop();
  }
}

// 1. Validate required files and syntax.
console.log(`Cartwise walkthrough (${CHECK_ONLY ? '--check mode' : 'live mode'})`);

for (const rel of [
  '.env.example',
  'compose.yaml',
  'seed/admin.mjs',
  'seed/seed.mjs',
  'shop-api/src/server.mjs',
  'shop-api/src/catalog.mjs',
  'shop-api/src/how-this-works.mjs',
  'personal-agent/src/agent.mjs',
  'personal-agent/src/jose.mjs',
  'app.json',
]) {
  if (existsSync(resolve(ROOT, rel))) pass(`File exists: ${rel}`);
  else fail(`File missing: ${rel}`);
}

for (const rel of [
  'seed/admin.mjs',
  'seed/seed.mjs',
  'shop-api/src/server.mjs',
  'shop-api/src/catalog.mjs',
  'shop-api/src/how-this-works.mjs',
  'personal-agent/src/agent.mjs',
  'personal-agent/src/jose.mjs',
]) {
  const check = spawnSync(process.execPath, ['--check', resolve(ROOT, rel)], { encoding: 'utf8' });
  if (check.status === 0) pass(`Syntax check: ${rel}`);
  else fail(`Syntax check: ${rel}`, check.stderr.trim());
}

// 2. Run personal-agent offline crypto self-test (ES256, PS384, delegations, Session JWT, DPoP, PKCE).
const selfTest = spawnSync(
  process.execPath,
  [resolve(ROOT, 'personal-agent/src/agent.mjs'), 'self-test'],
  { encoding: 'utf8' },
);
if (selfTest.status === 0) {
  pass('Personal agent crypto self-test (ES256, PS384, Session JWT, Delegation, DPoP, PKCE)');
} else {
  fail('Personal agent crypto self-test', selfTest.stderr || selfTest.stdout);
}

// 3. Check local Shop API HTTP wiring if shop-api dependencies are installed or SHOP_URL is running.
const hasShopDeps = existsSync(resolve(ROOT, 'shop-api/node_modules/express'));
const existingShopUrl = (process.env.SHOP_URL || '').replace(/\/+$/, '');

if (CHECK_ONLY) {
  if (existingShopUrl || hasShopDeps) {
    let tempServer = null;
    try {
      const targetUrl = existingShopUrl || (tempServer = await startTempShopApi()).baseUrl;

      const healthRes = await fetch(`${targetUrl}/healthz`);
      const healthJson = await healthRes.json();
      if (healthRes.status === 200 && healthJson.ok) pass('GET /healthz', `configured=${healthJson.configured}`);
      else fail('GET /healthz', `status=${healthRes.status}`);

      const homeRes = await fetch(`${targetUrl}/`);
      const homeHtml = await homeRes.text();
      if (homeRes.status === 200 && homeHtml.includes('Cartwise Coffee Co.')) pass('GET / renders Cartwise shop & setup check');
      else fail('GET /', `status=${homeRes.status}`);

      const htwRes = await fetch(`${targetUrl}/how-this-works`);
      const htwHtml = await htwRes.text();
      if (htwRes.status === 200 && htwHtml.includes('Live protocol trace')) pass('GET /how-this-works renders live dashboard');
      else fail('GET /how-this-works', `status=${htwRes.status}`);

      const htwApiRes = await fetch(`${targetUrl}/api/how-this-works`);
      const htwApi = await htwApiRes.json();
      if (htwApiRes.status === 200 && Array.isArray(htwApi.events) && htwApi.config) {
        pass('GET /api/how-this-works returns config status and event trace');
      } else {
        fail('GET /api/how-this-works', `status=${htwApiRes.status}`);
      }

      const openApiRes = await fetch(`${targetUrl}/openapi.json`);
      const openApi = await openApiRes.json();
      if (openApiRes.status === 200 && openApi.paths?.['/api/orders'] && openApi.paths?.['/api/catalog']) {
        pass('GET /openapi.json describes catalog, cart, orders, and tasks');
      } else {
        fail('GET /openapi.json', `status=${openApiRes.status}`);
      }

      const ordersRes = await fetch(`${targetUrl}/api/orders`, {
        headers: { 'Poppy-Version': '1.0' },
      });
      if (ordersRes.status === 503 || ordersRes.status === 400) {
        pass(`GET /api/orders without Poppy-Session refused cleanly (HTTP ${ordersRes.status})`);
      } else {
        fail('GET /api/orders without Poppy-Session', `unexpected HTTP ${ordersRes.status}`);
      }
    } finally {
      tempServer?.stop();
    }
  } else {
    pass('Local Shop API route smoke test skipped (run `npm run install:all` to enable HTTP checks in --check mode)');
  }
} else {
  await runLiveWalkthrough();
}

if (failures > 0) {
  console.error(`\nWalkthrough failed with ${failures} problem(s).`);
  process.exit(1);
}
console.log(
  skipped > 0
    ? `\nThe checks that ran passed. ${skipped} part(s) were skipped: see "skip" above.`
    : '\nAll Cartwise walkthrough checks passed.',
);
