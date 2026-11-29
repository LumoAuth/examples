#!/usr/bin/env node
// Automated end-to-end walkthrough verification for Invoice Copilot.
//
// Modes:
//   node e2e/walkthrough.mjs --check   Validates app files, manifest, .env, and
//                                      local MCP server health/401/metadata if running.
//   node e2e/walkthrough.mjs           Runs live Flows 1–4 against a configured
//                                      LumoAuth organization and local MCP server.
//   node e2e/walkthrough.mjs --full    Also runs Flows 5–6 (human approval in portal).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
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
  'mcp_REPLACE_ME',
  'agt_REPLACE_ME',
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

function decodeJwtPayload(token) {
  const parts = token.split('.');
  assert.equal(parts.length, 3, 'Expected a three-part JWT');
  return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
}

async function parseMcpResponse(response) {
  const contentType = response.headers.get('content-type') || '';
  const bodyText = await response.text();
  if (contentType.includes('text/event-stream')) {
    const dataLines = bodyText
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim())
      .filter(Boolean);
    const last = dataLines[dataLines.length - 1] || '{}';
    return JSON.parse(last);
  }
  return bodyText ? JSON.parse(bodyText) : {};
}

async function checkLocalMcpIfRunning(mcpUrl) {
  const origin = new URL(mcpUrl).origin;
  let healthResp;
  try {
    healthResp = await fetch(`${origin}/health`);
  } catch {
    console.log(`  - Local MCP server not running at ${origin} (skipped live HTTP probe).`);
    return false;
  }

  assert.equal(healthResp.status, 200, `GET ${origin}/health returned ${healthResp.status}`);
  const health = await healthResp.json();
  assert.equal(health.status, 'ok', 'Expected /health status=ok');
  console.log(`  [ok] GET ${origin}/health -> ok (resource: ${health.resource})`);

  const howResp = await fetch(`${origin}/how-this-works`);
  assert.equal(howResp.status, 200, `GET ${origin}/how-this-works returned ${howResp.status}`);
  const how = await howResp.json();
  assert.ok(Array.isArray(how.tools) && how.tools.length === 3, 'Expected 3 tools on /how-this-works');
  console.log(`  [ok] GET ${origin}/how-this-works -> ${how.tools.map((t) => t.name).join(', ')}`);

  const unauthResp = await fetch(mcpUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });
  assert.equal(unauthResp.status, 401, 'Unauthenticated POST /mcp must return HTTP 401');
  const challenge = unauthResp.headers.get('www-authenticate') || '';
  const metaMatch = /resource_metadata="([^"]+)"/.exec(challenge);
  assert.ok(metaMatch, `Expected resource_metadata in WWW-Authenticate: ${challenge}`);
  console.log(`  [ok] POST ${mcpUrl} (no token) -> 401 with resource_metadata`);

  const metaResp = await fetch(metaMatch[1]);
  assert.equal(metaResp.status, 200, `GET ${metaMatch[1]} returned ${metaResp.status}`);
  const meta = await metaResp.json();
  assert.ok(meta.resource, 'Protected resource metadata must include resource');
  assert.ok(
    Array.isArray(meta.authorization_servers) && meta.authorization_servers.length > 0,
    'Protected resource metadata must include authorization_servers',
  );
  console.log(`  [ok] GET ${metaMatch[1]} -> resource=${meta.resource}`);
  return true;
}

async function runCheckMode() {
  console.log('Invoice Copilot — check mode (--check)\n');

  const requiredFiles = [
    'README.md',
    '.env.example',
    'package.json',
    'compose.yaml',
    'app.json',
    'seed/admin.mjs',
    'seed/seed.mjs',
    'mcp/package.json',
    'mcp/tsconfig.json',
    'mcp/Dockerfile',
    'mcp/src/invoices.ts',
    'mcp/src/server.ts',
    'agent-js/package.json',
    'agent-js/src/trace.mjs',
    'agent-js/src/run.mjs',
    'agent-py/requirements.txt',
    'agent-py/run.py',
    'e2e/walkthrough.mjs',
  ];

  for (const rel of requiredFiles) {
    assert.ok(fs.existsSync(path.join(APP_ROOT, rel)), `Missing required file: ${rel}`);
  }
  console.log(`  [ok] All ${requiredFiles.length} required application files exist.`);

  const manifest = JSON.parse(fs.readFileSync(path.join(APP_ROOT, 'app.json'), 'utf8'));
  const envExampleText = fs.readFileSync(path.join(APP_ROOT, '.env.example'), 'utf8');
  for (const entry of manifest.env ?? []) {
    const name = typeof entry === 'string' ? entry : entry.name;
    assert.ok(envExampleText.includes(`${name}=`), `.env.example is missing ${name}`);
  }
  for (const part of manifest.parts ?? []) {
    for (const file of part.files ?? []) {
      const filePath = typeof file === 'string' ? file : file.path;
      assert.ok(fs.existsSync(path.join(APP_ROOT, filePath)), `app.json references missing file: ${filePath}`);
    }
  }
  console.log(`  [ok] app.json manifest validated (${manifest.parts.length} parts, ${manifest.env.length} env vars).`);

  const hasEnv = loadDotEnv();
  const baseUrl = (process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
  const org = isSet(process.env.LUMOAUTH_ORG_ID) ? process.env.LUMOAUTH_ORG_ID.trim() : '<org>';
  const requiredEnv = [
    ['LUMOAUTH_ORG_ID', `${baseUrl}/orgs/${org}/portal/onboarding`],
    ['LUMOAUTH_MCP_SERVER_ID', `${baseUrl}/orgs/${org}/portal/mcp-servers`],
    ['AGENT_CLIENT_ID', `${baseUrl}/orgs/${org}/portal/agents`],
    ['AGENT_CLIENT_SECRET', `${baseUrl}/orgs/${org}/portal/agents`],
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

  const mcpUrl = (process.env.MCP_URL || 'http://localhost:3101/mcp').replace(/\/+$/, '');
  await checkLocalMcpIfRunning(mcpUrl);
  console.log('\nCheck mode passed.');
}

async function runLiveWalkthrough() {
  loadDotEnv();

  const baseUrl = (process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
  const orgId = (process.env.LUMOAUTH_ORG_ID || '').trim();
  const clientId = (process.env.AGENT_CLIENT_ID || '').trim();
  const clientSecret = (process.env.AGENT_CLIENT_SECRET || '').trim();
  const mcpUrl = (process.env.MCP_URL || 'http://localhost:3101/mcp').replace(/\/+$/, '');
  const invoiceId = (process.env.INVOICE_ID || 'INV-88231').trim();

  if (!isSet(orgId) || !isSet(clientId) || !isSet(clientSecret)) {
    console.error('Live walkthrough requires LUMOAUTH_ORG_ID, AGENT_CLIENT_ID, and AGENT_CLIENT_SECRET in .env.');
    console.error('Run `npm run seed`, copy its output into .env, or run `npm run test:check` for offline validation.');
    process.exit(1);
  }

  console.log('Invoice Copilot — live walkthrough (Flows 1–4)\n');

  // Flow 1: 401 challenge + RFC 9728 metadata discovery
  const running = await checkLocalMcpIfRunning(mcpUrl);
  assert.ok(running, `Start the MCP server first (\`npm run dev\`) so ${mcpUrl} is reachable.`);

  const unauthResp = await fetch(mcpUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });
  const metaUrl = /resource_metadata="([^"]+)"/.exec(unauthResp.headers.get('www-authenticate') || '')[1];
  const meta = await (await fetch(metaUrl)).json();
  const resourceUri = meta.resource;

  // Flow 2: Client credentials -> RFC 8693 token exchange with RFC 8707 resource indicator
  const tokenEndpoint = `${baseUrl}/orgs/${encodeURIComponent(orgId)}/api/v1/oauth/token`;
  const ccResp = await fetch(tokenEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: clientId,
      client_secret: clientSecret,
    }),
  });
  assert.equal(ccResp.status, 200, `Client credentials failed (${ccResp.status})`);
  const { access_token: agentToken } = await ccResp.json();
  assert.ok(agentToken, 'Expected agent access_token');

  const exResp = await fetch(tokenEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
      subject_token: agentToken,
      subject_token_type: 'urn:ietf:params:oauth:token-type:access_token',
      resource: resourceUri,
      audience: resourceUri,
    }),
  });
  assert.equal(exResp.status, 200, `MCP token exchange failed (${exResp.status})`);
  const { access_token: mcpToken } = await exResp.json();
  const claims = decodeJwtPayload(mcpToken);
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  assert.ok(audiences.includes(resourceUri), `Token aud ${JSON.stringify(claims.aud)} does not match ${resourceUri}`);
  console.log(`  [ok] Flow 2: Minted MCP token with aud=${resourceUri}`);

  // Flow 3: list_invoices succeeds
  const listResp = await fetch(mcpUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${mcpToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'list_invoices', arguments: {} },
    }),
  });
  assert.equal(listResp.status, 200, `list_invoices returned HTTP ${listResp.status}`);
  const listRpc = await parseMcpResponse(listResp);
  assert.ok(!listRpc.result?.isError, `list_invoices unexpectedly failed: ${JSON.stringify(listRpc)}`);
  console.log('  [ok] Flow 3: list_invoices accepted the verified MCP token.');

  // Flow 4: Ask API denies invoices:refund, and MCP server returns RFC 9396 hint
  const askUrl = `${baseUrl}/orgs/${encodeURIComponent(orgId)}/api/v1/agents/ask`;
  const askResp = await fetch(askUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${agentToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ action: 'invoices:refund', context: { invoice_id: invoiceId } }),
  });
  assert.equal(askResp.status, 200, `Ask API returned HTTP ${askResp.status}`);
  const askBody = await askResp.json();
  assert.equal(askBody.allowed, false, 'Expected Ask API to deny invoices:refund');
  console.log(`  [ok] Flow 4a: Ask API denied invoices:refund (${askBody.reason || 'capability missing'}).`);

  const refundResp = await fetch(mcpUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${mcpToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'refund_invoice', arguments: { invoice_id: invoiceId } },
    }),
  });
  assert.equal(refundResp.status, 200, `refund_invoice returned HTTP ${refundResp.status}`);
  const refundRpc = await parseMcpResponse(refundResp);
  const refundMsg = refundRpc.result?.content?.[0]?.text || '';
  assert.ok(
    refundRpc.result?.isError && refundMsg.includes('authorization_details_hint='),
    `Expected refund_invoice refusal with authorization_details_hint, got: ${JSON.stringify(refundRpc)}`,
  );
  console.log('  [ok] Flow 4b: MCP server refused refund_invoice and returned RFC 9396 authorization_details_hint.');

  if (FULL_MODE) {
    console.log('\nRunning full interactive walkthrough (Flows 1–6) via agent-js/src/run.mjs...\n');
    const result = spawnSync('node', [path.join(APP_ROOT, 'agent-js', 'src', 'run.mjs')], {
      stdio: 'inherit',
      env: process.env,
    });
    process.exit(result.status ?? 1);
  }

  console.log('\nFlows 1–4 verified. Pass `--full` to run Flows 5–6 with live portal approval.');
}

(CHECK_MODE ? runCheckMode() : runLiveWalkthrough()).catch((error) => {
  console.error(`\nWalkthrough failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
