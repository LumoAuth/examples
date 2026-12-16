#!/usr/bin/env node
//   node e2e/walkthrough.mjs --check    Offline: files, settings, and the checks of the receiver.
//   node e2e/walkthrough.mjs            Also plays the walkthrough of the page in a browser. It
//                                       needs a filled .env, `npm run dev` in another terminal,
//                                       and Playwright (npm install && npx playwright install chromium).
//   node e2e/walkthrough.mjs --attack   Also runs the attack drill at the end. A second drill
//                                       within 30 minutes can get 429 and opens no new incident.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { APP_ROOT } from '../receiver/src/config.mjs';

const checkOnly = process.argv.includes('--check');
let failed = 0;

async function step(title, run) {
  try {
    await run();
    console.log(`PASS  ${title}`);
  } catch (error) {
    failed++;
    console.log(`FAIL  ${title}\n      ${error.message.replace(/\n/g, '\n      ')}`);
  }
}

await step('app.json names files that exist, and settings of .env.example', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(APP_ROOT, 'app.json'), 'utf8'));
  const settings = fs.readFileSync(path.join(APP_ROOT, '.env.example'), 'utf8');
  for (const file of manifest.parts.flatMap((part) => part.files.map((f) => f.path))) {
    assert.ok(fs.existsSync(path.join(APP_ROOT, file)), `missing file ${file}`);
  }
  for (const entry of manifest.env) {
    const name = entry.name ?? entry;
    assert.match(settings, new RegExp(`^${name}=`, 'm'), `.env.example has no ${name}`);
  }
});

await step('The attack script does nothing without a confirmation', () => {
  const run = (org, ...args) => spawnSync(process.execPath, ['scripts/attack-sandbox.mjs', '--dry-run', ...args], {
    cwd: APP_ROOT, encoding: 'utf8', env: { ...process.env, LUMOAUTH_ORG_ID: org },
  }).status;
  assert.equal(run('northwind-labs'), 2);
  assert.equal(run('northwind-labs', '--org', 'another'), 2);
  assert.equal(run('northwind-labs', '--org', 'northwind-labs'), 0);
  assert.equal(run('sandbox-drill-1a2b3c'), 0);
});

await step('The receiver checks signatures and bearer tokens', async () => {
  const { createApp } = await import('../receiver/src/server.mjs');
  const { verifySecurityEvent } = await import('../receiver/src/verify.mjs');
  const { loadSigningKey, signSessionRevoked } = await import('../receiver/src/ssf.mjs');
  const { createLocalJWKSet } = createRequire(path.join(APP_ROOT, 'receiver', 'package.json'))('jose');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'watchfloor-'));
  const keyPath = path.join(dir, 'key.pem');
  const env = {
    LUMOAUTH_URL: 'http://127.0.0.1:9',
    LUMOAUTH_ORG_ID: 'offline',
    LUMOAUTH_WEBHOOK_SECRET: 'whsec_offline',
    SSF_BEARER_TOKEN: 'ssf-offline',
    SSF_AUDIENCE: 'https://watchfloor.example.com',
    SIEM_BEARER_TOKEN: 'siem-offline',
    SSF_SIGNING_KEY_PATH: keyPath,
    COLLECTOR_URL: 'http://127.0.0.1:9',
  };
  const servers = [];
  const start = (extra = {}) => new Promise((resolve) => {
    const server = createApp({ ...env, ...extra }).app.listen(0, '127.0.0.1', () => {
      servers.push(server);
      resolve(`http://127.0.0.1:${server.address().port}`);
    });
  });
  try {
    const base = await start();
    const post = (url, headers, body) => fetch(url, { method: 'POST', headers, body }).then((r) => r.status);
    const body = JSON.stringify({ event: 'threat.incident.opened', data: { metadata: { severity: 'high' } } });
    const sign = (secret, time = Math.floor(Date.now() / 1000), id = randomUUID()) => ({
      'X-LumoAuth-Signature': `kid=v1,t=${time},id=${id},v1=${createHmac('sha256', secret).update(`${time}.${id}.${body}`).digest('hex')}`,
    });
    const hook = `${base}/webhooks/lumoauth`;
    assert.equal(await post(hook, sign('whsec_offline'), body), 200, 'a signed webhook');
    assert.equal(await post(hook, sign('whsec_other'), body), 401, 'a wrong secret');
    assert.equal(await post(hook, sign('whsec_offline', Math.floor(Date.now() / 1000) - 600), body), 401, 'an old signature');
    assert.equal(await post(hook, sign('whsec_offline'), `${body} `), 401, 'a changed body');
    assert.equal(await post(hook, {}, body), 401, 'no signature');
    assert.equal(
      await post(hook, { 'X-LumoAuth-Signature': 'x', 'X-LumoAuth-Signature-Previous': sign('whsec_offline')['X-LumoAuth-Signature'] }, body),
      200, 'the previous secret after a rotation',
    );

    const tunnel = `${await start({ ALLOW_UNSIGNED_TUNNEL: '1' })}/webhooks/lumoauth`;
    assert.equal(await post(tunnel, {}, body), 200, 'lumo tunnel on this machine');
    assert.equal(await post(tunnel, { 'X-Forwarded-For': '203.0.113.9' }, body), 401, 'an unsigned webhook through a proxy');

    assert.equal(await post(`${base}/ssf/receive`, { Authorization: 'Bearer other' }, 'x'), 401, 'a wrong signal bearer');
    assert.equal(await post(`${base}/ssf/receive`, { Authorization: 'Bearer ssf-offline' }, 'x'), 400, 'a signal that is no token');
    const json = { 'Content-Type': 'application/json' };
    const ocsf = JSON.stringify({ class_uid: 3002, severity_id: 3, message: 'offline', metadata: { labels: ['event_type:user.login_failed'] } });
    assert.equal(await post(`${base}/siem/ocsf`, json, ocsf), 401, 'an audit event without a bearer');
    assert.equal(await post(`${base}/siem/ocsf`, { ...json, Authorization: 'Bearer siem-offline' }, ocsf), 200, 'an audit event');
    assert.equal((await fetch(`${base}/api/me`)).status, 503, 'the console before the setup');

    const key = loadSigningKey(keyPath);
    const jwks = createLocalJWKSet(await (await fetch(`${base}/ssf/jwks.json`)).json());
    const expected = { jwks, issuer: 'https://a.example.com', audience: 'https://b.example.com' };
    const signal = signSessionRevoked(key, { issuer: expected.issuer, audience: expected.audience, email: 'maya@example.com', reason: 'check' });
    assert.equal((await verifySecurityEvent(signal.jwt, expected)).payload.sub_id.email, 'maya@example.com');
    await assert.rejects(verifySecurityEvent(signal.jwt, { ...expected, audience: 'https://c.example.com' }));
  } finally {
    servers.forEach((server) => server.close());
    fs.rmSync(dir, { recursive: true });
  }
});

if (!checkOnly) {
  const { runLiveWalkthrough } = await import('./live.mjs');
  await runLiveWalkthrough(step, { attack: process.argv.includes('--attack') }).catch((error) => {
    failed++;
    console.log(`FAIL  ${error.message}`);
  });
}
console.log(failed ? `\n${failed} step(s) failed.` : '\nAll steps passed.');
process.exit(failed ? 1 : 0);
