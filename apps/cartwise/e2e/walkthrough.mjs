#!/usr/bin/env node
// End-to-end walkthrough verification for Cartwise.
//
// Modes:
//   node e2e/walkthrough.mjs --check   Offline/local check: validates env files,
//                                      syntax, personal-agent crypto self-test,
//                                      and local shop-api HTTP routes.
//   node e2e/walkthrough.mjs           Live walkthrough check against LumoAuth
//                                      and a running (or auto-started) shop-api.

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import net from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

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
  // Live mode: verify .env, discovery documents, RFC 8414 link, and live poppySession() refusal.
  const required = ['LUMOAUTH_CLIENT_ID', 'LUMOAUTH_CLIENT_SECRET', 'COMPANY_DOMAIN'];
  if (!process.env.LUMOAUTH_CUSTOM_DOMAIN) required.unshift('LUMOAUTH_ORG_ID');
  const missing = required.filter((key) => !process.env[key]);
  if (missing.length > 0) {
    fail('Live configuration', `Missing ${missing.join(', ')} in .env. Run \`npm run seed\` first.`);
  } else {
    let tempServer = null;
    try {
      const configuredOrigin = (process.env.PUBLIC_ORIGIN || `http://localhost:${process.env.PORT || 8787}`).replace(/\/+$/, '');
      let targetUrl = existingShopUrl || configuredOrigin;
      const alreadyRunning = await waitForHealth(targetUrl, 1000);
      if (!alreadyRunning) {
        if (!hasShopDeps) {
          throw new Error('Shop API is not running and shop-api/node_modules is not installed. Run `npm run install:all` first.');
        }
        tempServer = await startTempShopApi();
        targetUrl = tempServer.baseUrl;
      }

      const domain = process.env.COMPANY_DOMAIN.trim().toLowerCase();
      const poppyRes = await fetch(`${targetUrl}/.well-known/poppy.json`, { redirect: 'manual' });
      const poppy = poppyRes.status === 200 ? await poppyRes.json() : null;
      if (
        poppy &&
        poppy.organization?.domain?.toLowerCase() === domain &&
        poppy.auth?.scopes?.['orders:read'] &&
        poppy.auth?.scopes?.['orders:write']
      ) {
        pass('GET /.well-known/poppy.json', `domain=${domain}, scopes=orders:read,orders:write`);
      } else {
        fail('GET /.well-known/poppy.json', `status=${poppyRes.status}`);
      }

      const prmRes = await fetch(`${targetUrl}/.well-known/oauth-protected-resource`, { redirect: 'manual' });
      const prm = prmRes.status === 200 ? await prmRes.json() : null;
      const issuer = prm?.authorization_servers?.[0];
      if (prm && prm.resource === `https://${domain}` && issuer) {
        pass('GET /.well-known/oauth-protected-resource', `issuer=${issuer}`);
      } else {
        fail('GET /.well-known/oauth-protected-resource', `status=${prmRes.status}`);
      }

      if (issuer) {
        const issuerUrl = new URL(issuer);
        const metaUrl = `${issuerUrl.origin}/.well-known/oauth-authorization-server${issuerUrl.pathname === '/' ? '' : issuerUrl.pathname}`;
        const metaRes = await fetch(metaUrl);
        const meta = metaRes.status === 200 ? await metaRes.json() : null;
        if (meta && (meta.protected_resources ?? []).includes(`https://${domain}`)) {
          pass('Issuer RFC 8414 metadata confirms domain in protected_resources');
        } else {
          fail('Issuer RFC 8414 metadata check', `status=${metaRes.status}`);
        }
      }

      const verifyRes = await fetch(`${targetUrl}/api/orders`, {
        headers: { 'Poppy-Version': '1.0' },
      });
      const verifyBody = await verifyRes.json().catch(() => null);
      if (verifyRes.status === 400 && verifyBody?.error === 'invalid_session') {
        pass('poppySession() relayed LumoAuth 400 invalid_session unchanged');
      } else {
        fail('poppySession() verification check', `status=${verifyRes.status} body=${JSON.stringify(verifyBody)}`);
      }

      const htwRes = await fetch(`${targetUrl}/api/how-this-works`);
      const htw = await htwRes.json();
      if (htwRes.status === 200 && htw.events.length >= 2) {
        pass('GET /api/how-this-works captured live discovery and verification steps', `${htw.events.length} events`);
      } else {
        fail('GET /api/how-this-works', `events=${htw.events?.length ?? 0}`);
      }
    } catch (error) {
      fail('Live walkthrough execution', error.message);
    } finally {
      tempServer?.stop();
    }
  }
}

if (failures > 0) {
  console.error(`\nWalkthrough failed with ${failures} problem(s).`);
  process.exit(1);
}
console.log('\nAll Cartwise walkthrough checks passed.');
