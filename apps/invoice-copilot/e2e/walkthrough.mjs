#!/usr/bin/env node
// Automated end-to-end walkthrough verification for Invoice Copilot.
//
// Modes:
//   node e2e/walkthrough.mjs --check   Validates app files, manifest, .env, and
//                                      local MCP server health/401/metadata if running.
//   node e2e/walkthrough.mjs           Runs Flows 1–4 against your LumoAuth organization and
//                                      the running MCP server. Goes on with Flows 5–6 when it
//                                      can answer the approvals itself (see e2e/approver.mjs):
//                                        - a denied refund leaves the invoice as it was
//                                        - an approved refund runs once, for one invoice only
//                                        - the revoked approval is refused
//                                        - the Python agent does the same for a second invoice
//   node e2e/walkthrough.mjs --full    Runs Flows 1–6 and waits for you to answer in the portal.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openInbox } from './approver.mjs';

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
    'e2e/approver.mjs',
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
    ['MCP_CLIENT_ID', `${baseUrl}/orgs/${org}/portal/applications`],
    ['MCP_CLIENT_SECRET', `${baseUrl}/orgs/${org}/portal/applications`],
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

/** Runs one agent with --json and answers its request. Returns the steps of its trace by ID. */
async function runAgent(command, args, { invoiceId, inbox, decision }) {
  const child = spawn(command, [...args, '--json'], {
    cwd: APP_ROOT,
    env: { ...process.env, INVOICE_ID: invoiceId },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => (stdout += chunk));
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
    if (!inbox) process.stderr.write(chunk); // tells you where to answer
  });
  const exited = new Promise((resolve) => child.on('close', resolve));
  if (inbox && decision) {
    try {
      await inbox.answer(decision, invoiceId);
    } catch (error) {
      child.kill();
      throw new Error(`${error.message}\n${stderr}`);
    }
  }
  assert.equal(await exited, 0, `The agent failed:\n${stderr}`);
  const { steps } = JSON.parse(stdout);
  return Object.fromEntries(steps.map((step) => [step.id, step]));
}

function assertRefunded(steps, invoiceId) {
  assert.equal(steps['jit-approval']?.data?.status, 'approved', 'Expected an approved request');
  const details = steps['jit-approval'].token.claims.permissions.authorization_details;
  assert.deepEqual(details.map((d) => d.identifier), [invoiceId], 'The JIT token must name one invoice');
  assert.equal(steps['refund-approved']?.data?.invoice?.status, 'refunded', 'Expected a refunded invoice');
  assert.equal(steps['refund-isolation']?.state, 'done', 'The approval must not cover another invoice');
  assert.equal(steps['complete-task']?.state, 'done', 'Expected the task to be completed');
  assert.equal(steps['revoked-token']?.state, 'done', 'The revoked approval must be refused');
}

async function runApprovalFlows(inbox, invoiceId) {
  const node = [path.join(APP_ROOT, 'agent-js', 'src', 'run.mjs')];
  const otherId = invoiceId === 'INV-88232' ? 'INV-88231' : 'INV-88232';

  if (inbox) {
    const denied = await runAgent(process.execPath, node, { invoiceId, inbox, decision: 'deny' });
    assert.equal(denied['jit-approval']?.data?.status, 'denied', 'Expected a denied request');
    assert.ok(!denied['refund-approved'], 'A denied request must not lead to a refund');
    console.log(`  [ok] Flow 5a: The approver denied ${invoiceId}. The agent made no refund.`);
  } else {
    console.log(`\nFlows 5–6: approve the request for ${invoiceId} in the portal.\n`);
  }

  const approved = await runAgent(process.execPath, node, { invoiceId, inbox, decision: 'approve' });
  assertRefunded(approved, invoiceId);
  console.log(`  [ok] Flow 5b: The approver approved ${invoiceId}. LumoAuth issued a token for this invoice.`);
  console.log(`  [ok] Flow 6: ${invoiceId} was refunded, ${otherId} was refused, and so was the revoked approval.`);
  const events = approved['audit-logs']?.data?.events?.map((event) => event.eventType);
  if (events) {
    for (const type of ['agent.capability_check_denied', 'jit.permission_approved', 'jit.token_issued', 'jit.task_completed']) {
      assert.ok(events.includes(type), `Expected ${type} in the audit log, got ${events.join(', ')}`);
    }
    console.log(`  [ok] Flow 6: The audit log has ${events.length} entries for this run.`);
  }

  const again = await runAgent(process.execPath, node, { invoiceId, inbox: null });
  assert.ok(again['not-refundable'] && !again['jit-approval'], 'A refunded invoice must not be requested again');
  console.log(`  [ok] Second run: the agent asks nobody to approve ${invoiceId} again.`);

  const python = process.env.PYTHON || 'python3';
  if (spawnSync(python, ['-c', 'import fastmcp, lumoauth']).status !== 0) {
    console.log('  - Python agent skipped: install agent-py/requirements.txt, or set PYTHON to its virtual environment.');
    return;
  }
  if (!inbox) console.log(`\nPython agent: approve the request for ${otherId} in the portal.\n`);
  const twin = await runAgent(python, [path.join(APP_ROOT, 'agent-py', 'run.py')], {
    invoiceId: otherId,
    inbox,
    decision: 'approve',
  });
  assertRefunded(twin, otherId);
  console.log(`  [ok] Python agent: the same six flows for ${otherId}.`);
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

  console.log('Invoice Copilot — live walkthrough\n');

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
  const invoices = JSON.parse(listRpc.result.content[0].text).invoices;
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

  const inbox = FULL_MODE
    ? null
    : await openInbox({
        baseUrl,
        orgId,
        email: (process.env.APPROVER_EMAIL || '').trim(),
        password: process.env.APPROVER_PASSWORD || '',
      });
  if (!inbox && !FULL_MODE) {
    console.log('\nFlows 1–4 verified. Pass `--full` to run Flows 5–6 and answer the request yourself.');
    return;
  }
  const used = invoices.filter((invoice) => invoice.status === 'refunded').map((invoice) => invoice.id);
  assert.equal(used.length, 0, `${used.join(', ')} already refunded. Restart the MCP server to reset its invoices.`);
  try {
    await runApprovalFlows(inbox, invoiceId);
  } finally {
    await inbox?.close();
  }
  console.log('\nAll six flows verified.');
}

(CHECK_MODE ? runCheckMode() : runLiveWalkthrough()).catch((error) => {
  console.error(`\nWalkthrough failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
