#!/usr/bin/env node
/**
 * End-to-end walkthrough and self-check script for Concierge.
 *
 * Modes:
 *   node e2e/walkthrough.mjs --check   Validates app.json, referenced files,
 *                                      .env.example coverage, mock OAuth 2.0 +
 *                                      PKCE + revocation flow, and optional
 *                                      local service health endpoints.
 *   node e2e/walkthrough.mjs           Runs the live Concierge verification
 *                                      against your configured sandbox org and
 *                                      running local services.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { APP_ROOT, loadDotEnv } from '../seed/admin.mjs';

loadDotEnv();

const checkOnly = process.argv.includes('--check');
const webUrl = (process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '');
const agentUrl = (process.env.CONCIERGE_AGENT_URL || 'http://localhost:4101').replace(/\/+$/, '');
const mcpUrl = (process.env.TRAVEL_MCP_URL || 'http://localhost:4102/mcp').replace(/\/+$/, '');
const calendarUrl = (process.env.CALENDAR_API_URL || 'http://localhost:4103').replace(/\/+$/, '');
const travelUrl = (process.env.TRAVEL_API_URL || 'http://localhost:4104').replace(/\/+$/, '');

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
 * Verifies the sample Northwind Calendar and Globex Travel OAuth 2.0 servers
 * end to end on temporary local ports (authorization code + PKCE S256,
 * token exchange, API read/write, refresh rotation, and RFC 7009 revocation).
 */
async function verifyMockOAuthFlow() {
  const calPort = 44103;
  const trvPort = 44104;
  const child = spawn('node', ['server.mjs'], {
    cwd: resolve(APP_ROOT, 'mock-services'),
    env: {
      ...process.env,
      CALENDAR_PORT: String(calPort),
      TRAVEL_PORT: String(trvPort),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    // Wait up to 4 seconds for both mock servers to start.
    for (let attempt = 0; attempt < 40; attempt++) {
      const health = await probe(`http://127.0.0.1:${calPort}/healthz`);
      if (health.reachable && health.status === 200) break;
      await new Promise((r) => setTimeout(r, 100));
    }

    const calBase = `http://127.0.0.1:${calPort}`;
    const trvBase = `http://127.0.0.1:${trvPort}`;

    // Exercise Authorization Code + PKCE S256 on Northwind Calendar.
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const redirectUri = 'https://app.lumoauth.dev/account/connections/1/callback';

    const consentForm = new URLSearchParams({
      client_id: 'northwind-calendar-client',
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'calendar:read calendar:write',
      state: 'check-state-1',
      code_challenge: challenge,
      code_challenge_method: 'S256',
      subject: 'jordan@northwind-labs.example',
      decision: 'allow',
    });
    const authorizeRes = await fetch(`${calBase}/oauth/authorize`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: consentForm,
    });
    assert.equal(authorizeRes.status, 302, 'Calendar authorize must redirect back with code');
    const location = new URL(authorizeRes.headers.get('location') || '');
    const code = location.searchParams.get('code');
    assert.ok(code, 'Authorize redirect must include code');
    assert.equal(location.searchParams.get('state'), 'check-state-1');

    // Exchange authorization code with PKCE verifier.
    const tokenRes = await fetch(`${calBase}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
        client_id: 'northwind-calendar-client',
        client_secret: 'northwind-calendar-secret',
        code_verifier: verifier,
      }),
    });
    assert.equal(tokenRes.status, 200, 'Calendar token endpoint must issue tokens');
    const tokens = await tokenRes.json();
    assert.ok(tokens.access_token && tokens.refresh_token, 'Expected access_token and refresh_token');

    // Read Friday events using the issued access token.
    const eventsRes = await fetch(`${calBase}/v1/events?day=Friday`, {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    assert.equal(eventsRes.status, 200);
    const eventsBody = await eventsRes.json();
    assert.ok(Array.isArray(eventsBody.events) && eventsBody.events.length >= 2);

    // Refresh token rotation.
    const refreshRes = await fetch(`${calBase}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: tokens.refresh_token,
        client_id: 'northwind-calendar-client',
        client_secret: 'northwind-calendar-secret',
      }),
    });
    assert.equal(refreshRes.status, 200);
    const refreshed = await refreshRes.json();
    assert.notEqual(refreshed.access_token, tokens.access_token);

    // Revoke token and verify API rejects it.
    const revokeRes = await fetch(`${calBase}/oauth/revoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        token: refreshed.access_token,
        client_id: 'northwind-calendar-client',
        client_secret: 'northwind-calendar-secret',
      }),
    });
    assert.equal(revokeRes.status, 200);
    const afterRevoke = await fetch(`${calBase}/v1/events`, {
      headers: { Authorization: `Bearer ${refreshed.access_token}` },
    });
    assert.equal(afterRevoke.status, 401, 'Revoked token must be rejected by Calendar API');

    // Verify Travel service health too.
    const travelHealth = await fetch(`${trvBase}/healthz`);
    assert.equal(travelHealth.status, 200);
    logStep(
      'ok',
      'Sample OAuth 2.0 + API services',
      'verified PKCE auth code, Calendar read, refresh rotation, RFC 7009 revoke, and Travel health',
    );
  } finally {
    child.kill('SIGTERM');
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

  // 3. Exercise the sample Calendar & Travel OAuth 2.0 + PKCE + revocation servers locally.
  await verifyMockOAuthFlow();

  // 4. Report .env readiness without failing when unconfigured.
  const requiredEnv = [
    'LUMOAUTH_ORG_ID',
    'LUMOAUTH_API_KEY',
    'NEXT_PUBLIC_LUMOAUTH_CLIENT_ID',
    'LUMOAUTH_CLIENT_SECRET',
    'LUMOAUTH_SECRET',
    'AGENT_CLIENT_ID',
    'AGENT_CLIENT_SECRET',
    'TRAVEL_MCP_SERVER_ID',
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
    ['Next.js mobile app', webUrl],
    ['Concierge agent CIMD', `${agentUrl}/oauth/client-metadata.json`],
    ['Travel MCP metadata', `${originOf(mcpUrl)}/.well-known/oauth-protected-resource/mcp`],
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

async function runLiveWalkthrough() {
  console.log('Running live Concierge walkthrough...\n');

  const requiredEnv = [
    'LUMOAUTH_ORG_ID',
    'LUMOAUTH_API_KEY',
    'AGENT_CLIENT_ID',
    'AGENT_CLIENT_SECRET',
    'TRAVEL_MCP_SERVER_ID',
  ];
  const missing = requiredEnv.filter((key) => !process.env[key]);
  if (missing.length > 0) {
    console.error(`Missing settings in .env: ${missing.join(', ')}`);
    console.error('Run `npm run seed` first, or pass `--check` for offline validation.');
    process.exit(1);
  }

  // Step 1: Sample outside OAuth services are reachable.
  for (const [label, base] of [
    ['Northwind Calendar API', calendarUrl],
    ['Globex Travel API', travelUrl],
  ]) {
    const res = await probe(`${base}/healthz`);
    assert.ok(res.reachable && res.status === 200, `${label} not reachable at ${base}`);
    logStep('ok', label, `healthy at ${base}`);
  }

  // Step 2: Travel MCP server serves RFC 9728 metadata and challenges unauthenticated requests.
  const metaUrl = `${originOf(mcpUrl)}/.well-known/oauth-protected-resource/mcp`;
  const meta = await probe(metaUrl);
  assert.ok(meta.reachable && meta.status === 200, `Travel MCP metadata failed at ${metaUrl}`);
  const unauth = await probe(mcpUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });
  assert.ok(unauth.reachable && unauth.status === 401, 'Travel MCP must challenge unauthenticated calls with 401');
  logStep('ok', 'Travel MCP protection', 'RFC 9728 metadata 200 and unauthenticated challenge 401');

  // Step 3: Concierge agent serves CIMD metadata and loads its live LumoAuth identity, budget, and connections.
  const cimdRes = await probe(`${agentUrl}/oauth/client-metadata.json`);
  assert.ok(cimdRes.reachable && cimdRes.status === 200, `CIMD metadata unreachable at ${agentUrl}`);
  const cimdDoc = JSON.parse(cimdRes.body);
  assert.ok(cimdDoc.client_id && cimdDoc.client_name, 'CIMD document must include client_id and client_name');
  logStep('ok', 'CIMD metadata document', `${cimdDoc.client_id} (${cimdDoc.token_endpoint_auth_method})`);

  const stateRes = await probe(`${agentUrl}/state`);
  assert.ok(stateRes.reachable && stateRes.status === 200, `Agent /state failed: ${stateRes.body}`);
  const state = JSON.parse(stateRes.body);
  assert.equal(state.ok, true);
  logStep(
    'ok',
    'Concierge agent state',
    `${state.identity?.name} (${state.identity?.agentId}), ${state.connections?.length ?? 0} vault connection(s)`,
  );

  // Step 4: Optional delegated chat turn when USER_ACCESS_TOKEN is provided.
  if (process.env.USER_ACCESS_TOKEN) {
    const chatRes = await fetch(`${agentUrl}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: 'Check my calendar for Friday and find flights to Lisbon.',
        userAccessToken: process.env.USER_ACCESS_TOKEN,
        userEmail: process.env.APPROVER_EMAIL || 'jordan@northwind-labs.example',
        sessionId: 'e2e-concierge',
      }),
    });
    const chat = await chatRes.json();
    assert.equal(chatRes.status, 200, `Delegated chat failed: ${JSON.stringify(chat)}`);
    logStep('ok', 'Delegated chat turn', chat.reply?.slice(0, 90) || 'completed');
  } else {
    logStep('warn', 'Delegated chat turn', 'set USER_ACCESS_TOKEN or test interactively in the browser at ' + webUrl);
  }

  console.log('\nLive walkthrough checks passed.');
}

if (checkOnly) {
  await runCheckMode();
} else {
  await runLiveWalkthrough();
}
