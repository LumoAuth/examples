// End-to-end walkthrough verification for Sundry.
//
// Modes:
//   node e2e/walkthrough.mjs --check   Offline/local verification: checks layout,
//                                      boots the Express Orders API on an ephemeral
//                                      port, verifies guest checkout, Bearer guard,
//                                      HMAC webhook signing & deduplication, mock CRM
//                                      forwarding, and abuse-sim --dry-run.
//   node e2e/walkthrough.mjs           Live verification against .env + running services.
//                                      With SHOPPER_EMAIL, also the whole walkthrough in
//                                      a browser: checkout, passkey, profile questions.

import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runBrowserWalkthrough } from './browser.mjs';

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const checkOnly = process.argv.includes('--check');

function loadDotEnv(filePath = resolve(ROOT_DIR, '.env')) {
  if (!existsSync(filePath)) return false;
  for (const rawLine of readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    if (!key || (process.env[key] !== undefined && process.env[key] !== '')) continue;
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
  return true;
}

loadDotEnv();

function signWebhook(secret, deliveryId, rawBody, timestamp = Math.floor(Date.now() / 1000)) {
  const sig = createHmac('sha256', secret)
    .update(`${timestamp}.${deliveryId}.`)
    .update(rawBody)
    .digest('hex');
  return `kid=test,t=${timestamp},id=${deliveryId},v1=${sig}`;
}

async function runCheckMode() {
  console.log('Running Sundry walkthrough checks (--check)...\n');

  // 1. Verify required files and manifest structure.
  const requiredFiles = [
    'README.md',
    '.env.example',
    'package.json',
    'compose.yaml',
    'app.json',
    'seed/admin.mjs',
    'seed/seed.mjs',
    'api/package.json',
    'api/Dockerfile',
    'api/src/server.mjs',
    'api/src/abuse-sim.mjs',
    'web/package.json',
    'web/tsconfig.json',
    'web/app/layout.tsx',
    'web/app/page.tsx',
    'web/app/checkout/page.tsx',
    'web/app/account/page.tsx',
    'web/app/api/auth/[...lumoauth]/route.ts',
    'web/components/ConfigCheck.tsx',
    'web/components/HowThisWorks.tsx',
  ];
  for (const rel of requiredFiles) {
    assert.ok(existsSync(resolve(ROOT_DIR, rel)), `Missing required file: ${rel}`);
  }
  const manifest = JSON.parse(readFileSync(resolve(ROOT_DIR, 'app.json'), 'utf8'));
  assert.ok(Array.isArray(manifest.parts) && manifest.parts.length === 2, 'app.json must define 2 parts');
  console.log('[1/4] Required files and app.json manifest verified.');

  // 2. Verify abuse simulator offline dry-run trace.
  const dryOut = execFileSync('node', [resolve(ROOT_DIR, 'api/src/abuse-sim.mjs'), '--dry-run'], {
    encoding: 'utf8',
  });
  assert.match(dryOut, /oauth\/magic-link/, 'abuse-sim dry-run should reference /oauth/magic-link');
  assert.match(dryOut, /oauth\/check-email/, 'abuse-sim dry-run should reference /oauth/check-email');
  console.log('[2/4] Sandbox abuse simulator (--dry-run) verified.');

  // 3. Boot Express Orders API locally if api/node_modules is installed.
  const apiNodeModules = resolve(ROOT_DIR, 'api/node_modules');
  if (!existsSync(apiNodeModules)) {
    console.log('[3/4] Skipping live Express route checks (run `npm run install:all` first).');
    console.log('[4/4] Static check passed.');
    return;
  }

  // A receiver on this machine stands in for the marketing tool.
  const forwarded = [];
  const marketing = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      forwarded.push(JSON.parse(body));
      res.end();
    });
  });
  await new Promise((ready) => marketing.listen(0, '127.0.0.1', ready));

  const testSecret = 'whsec_test_sundry_walkthrough_secret';
  process.env.LUMOAUTH_WEBHOOK_SECRET = testSecret;
  process.env.LUMOAUTH_API_KEY = ''; // No request to LumoAuth in this mode.
  process.env.FORWARD_URL = `http://127.0.0.1:${marketing.address().port}/events`;

  const { createApp } = await import(resolve(ROOT_DIR, 'api/src/server.mjs'));
  const app = createApp();
  const server = await new Promise((resolveServer) => {
    const s = app.listen(0, '127.0.0.1', () => resolveServer(s));
  });

  try {
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;

    // Health + catalogue
    const health = await fetch(`${base}/health`).then((r) => r.json());
    assert.equal(health.ok, true);
    const catalog = await fetch(`${base}/products`).then((r) => r.json());
    assert.equal(catalog.products.length, 3);

    // Guest order creation
    const guestRes = await fetch(`${base}/orders/guest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'maya.chen@example.com',
        items: [{ sku: 'kettle-gooseneck', quantity: 1 }],
      }),
    });
    assert.equal(guestRes.status, 201);
    const guestBody = await guestRes.json();
    assert.equal(guestBody.order.totalCents, 8900);
    assert.equal(guestBody.order.status, 'pending_verification');

    // Claim guard rejects unauthenticated requests
    const unauthClaim = await fetch(`${base}/orders/${guestBody.order.id}/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ guestClaimToken: guestBody.guestClaimToken }),
    });
    assert.equal(unauthClaim.status, 401);

    console.log('[3/4] Express Orders API catalogue, guest checkout, and Bearer auth guard verified.');

    // Webhook HMAC verification, duplicate rejection, and CRM transform
    const deliveryId = 'dlv_test_001';
    const webhookPayload = JSON.stringify({
      event: 'user.created',
      timestamp: new Date().toISOString(),
      tenant: 'northwind-sandbox',
      data: {
        target_id: 'usr_demo_maya',
        target_name: 'Maya Chen',
        metadata: { email: 'maya.chen@example.com' },
      },
    });

    const unsignedRes = await fetch(`${base}/webhooks/lumoauth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-LumoAuth-Event': 'user.created' },
      body: webhookPayload,
    });
    assert.equal(unsignedRes.status, 401);

    const badSigRes = await fetch(`${base}/webhooks/lumoauth`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-LumoAuth-Event': 'user.created',
        'X-LumoAuth-Signature': 'kid=test,t=1,id=bad,v1=deadbeef',
      },
      body: webhookPayload,
    });
    assert.equal(badSigRes.status, 401);

    const goodHeader = signWebhook(testSecret, deliveryId, webhookPayload);
    const firstDelivery = await fetch(`${base}/webhooks/lumoauth`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-LumoAuth-Event': 'user.created',
        'X-LumoAuth-Signature': goodHeader,
      },
      body: webhookPayload,
    });
    assert.equal(firstDelivery.status, 200);

    const repeatDelivery = await fetch(`${base}/webhooks/lumoauth`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-LumoAuth-Event': 'user.created',
        'X-LumoAuth-Signature': goodHeader,
      },
      body: webhookPayload,
    });
    const repeatBody = await repeatDelivery.json();
    assert.equal(repeatBody.duplicate, true);

    // The API forwards the event after its answer.
    for (let i = 0; i < 40 && forwarded.length === 0; i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(forwarded.length, 1);
    assert.equal(forwarded[0].type, 'signed_up');
    assert.equal(forwarded[0].email, 'maya.chen@example.com');

    // The events hold personal data, so the list needs a sign-in.
    assert.equal((await fetch(`${base}/crm/events`)).status, 401);

    console.log('[4/4] Webhook HMAC-SHA256 verification, idempotent deduplication, and CRM forwarding verified.');
  } finally {
    await new Promise((resolveClose) => server.close(resolveClose));
    marketing.close();
  }
}

async function runLiveMode() {
  const lumoUrl = (process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
  const orgId = (process.env.LUMOAUTH_ORG_ID || '').trim();
  const clientId = (process.env.LUMOAUTH_CLIENT_ID || process.env.NEXT_PUBLIC_LUMOAUTH_CLIENT_ID || '').trim();
  const webUrl = (process.env.WEB_URL || 'http://localhost:3000').replace(/\/+$/, '');
  const ordersUrl = (process.env.ORDERS_API_URL || 'http://localhost:4100').replace(/\/+$/, '');

  if (!orgId || !clientId) {
    console.error('Live walkthrough requires LUMOAUTH_ORG_ID and LUMOAUTH_CLIENT_ID in .env.');
    console.error('Run `npm run seed`, or run offline verification with `npm run test:e2e:check`.');
    process.exit(1);
  }

  console.log(`Verifying Sundry live wiring against "${orgId}" (${lumoUrl})...\n`);

  // 1. Check live LumoAuth email-first discovery.
  const checkRes = await fetch(`${lumoUrl}/orgs/${orgId}/api/v1/oauth/check-email`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: new URL(webUrl).origin,
    },
    body: JSON.stringify({ email: 'maya.chen@example.com', client_id: clientId }),
  });
  const checkBody = await checkRes.json().catch(() => ({}));
  assert.equal(checkRes.status, 200, `check-email failed (${checkRes.status}): ${JSON.stringify(checkBody)}`);
  assert.equal(checkBody.magic_link_enabled, true, 'magic_link_enabled should be true after `npm run seed`');
  assert.equal(checkBody.passkey_enabled, true, 'passkey_enabled should be true after `npm run seed`');
  console.log('[1/3] LumoAuth email-first endpoint answered 200 (magic links and passkeys enabled).');

  // 2. Check local Orders API health.
  const apiHealthRes = await fetch(`${ordersUrl}/health`);
  assert.equal(apiHealthRes.status, 200, `Orders API health check failed at ${ordersUrl}/health`);
  console.log(`[2/3] Express Orders API healthy at ${ordersUrl}.`);

  // 3. Check local Next.js Storefront.
  const webRes = await fetch(webUrl);
  assert.equal(webRes.status, 200, `Next.js storefront unreachable at ${webUrl}`);
  console.log(`[3/3] Next.js Storefront responding at ${webUrl}.`);

  // 4. The walkthrough of the README in a browser.
  const email = (process.env.SHOPPER_EMAIL || '').trim().toLowerCase();
  if (!email) {
    console.log('\n[skip] Browser walkthrough: set SHOPPER_EMAIL to a new address of your own mailbox.');
    console.log('  SHOPPER_EMAIL=you+sundry1@your-domain.example npm run test:e2e');
    return;
  }
  console.log('\nBrowser walkthrough');
  await runBrowserWalkthrough({
    webUrl,
    accountSecurityUrl: `${lumoUrl}/account/security`,
    email,
    webhooks: Boolean(process.env.WEBHOOK_URL && process.env.LUMOAUTH_WEBHOOK_SECRET),
    log: (line) => console.log(`    ${line}`),
  });
}

(checkOnly ? runCheckMode() : runLiveMode()).catch((error) => {
  console.error('\nWalkthrough verification failed:', error.message);
  process.exit(1);
});
