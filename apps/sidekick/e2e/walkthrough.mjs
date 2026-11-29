#!/usr/bin/env node
// Automated walkthrough verification for Sidekick.
//
// Modes:
//   node e2e/walkthrough.mjs --check   Validate files, config wiring, mock-chat
//                                      approval flow, owner-only refusal,
//                                      receipt hashing, and both demo task runners.
//   node e2e/walkthrough.mjs           Run all --check assertions plus live
//                                      LumoAuth Admin API checks when .env has
//                                      LUMOAUTH_ORG_ID and LUMOAUTH_API_KEY.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { createAppServer } from '../mock-chat/server.mjs';
import { call, getConfig, list, loadEnv } from '../seed/admin.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHECK_ONLY = process.argv.includes('--check');

function runChild(cmd, args, { env }) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('error', reject);
    child.on('close', (status) => resolve({ status, stdout, stderr }));
  });
}

function step(label) {
  console.log(`  ✓ ${label}`);
}

function checkRequiredFiles() {
  const required = [
    'README.md',
    '.env.example',
    'package.json',
    'compose.yaml',
    'app.json',
    'seed/admin.mjs',
    'seed/seed.mjs',
    'openclaw-host/Dockerfile',
    'openclaw-host/openclaw.config.json',
    'openclaw-host/setup.sh',
    'openclaw-host/tasks/mock-llm.mjs',
    'openclaw-host/tasks/demo-tasks.mjs',
    'openclaw-host/workspace/notes.md',
    'openclaw-host/workspace/report.txt',
    'hermes-host/Dockerfile',
    'hermes-host/config.yaml',
    'hermes-host/setup.sh',
    'hermes-host/tasks/run_tasks.py',
    'hermes-host/workspace/notes.md',
    'hermes-host/workspace/report.txt',
    'mock-chat/Dockerfile',
    'mock-chat/package.json',
    'mock-chat/server.mjs',
    'mock-chat/public/index.html',
    'e2e/walkthrough.mjs',
  ];
  for (const rel of required) {
    assert.ok(fs.existsSync(path.join(ROOT, rel)), `Missing required file: ${rel}`);
  }

  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8'));
  for (const p of manifest.parts) {
    for (const f of p.files) {
      const filePath = typeof f === 'string' ? f : f.path;
      assert.ok(fs.existsSync(path.join(ROOT, filePath)), `app.json references missing file: ${filePath}`);
    }
  }
  const openclawCfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'openclaw-host/openclaw.config.json'), 'utf8'));
  assert.equal(openclawCfg.plugins?.entries?.lumoauth?.enabled, true, 'OpenClaw config must enable lumoauth plugin');
  assert.ok(
    openclawCfg.plugins?.entries?.lumoauth?.hooks?.timeouts?.before_tool_call >= 180000,
    'OpenClaw before_tool_call timeout should be >= 180000 ms for chat approvals',
  );
  step('Required files, app.json references, and OpenClaw Guard settings verified');
}

async function runLocalFlowChecks() {
  const server = createAppServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    // 1. Health & configuration checklist
    const health = await fetch(`${base}/healthz`);
    assert.equal(health.status, 200);
    const healthJson = await health.json();
    assert.equal(healthJson.ok, true);

    const cfgRes = await fetch(`${base}/api/config`);
    assert.equal(cfgRes.status, 200);
    const cfg = await cfgRes.json();
    assert.ok(Array.isArray(cfg.checks) && cfg.checks.length >= 3, 'Config endpoint must list required checks');

    const html = await (await fetch(`${base}/`)).text();
    assert.match(html, /How this works/, 'Web UI must render the How this works panel');
    assert.match(html, /Configuration check/, 'Web UI must render the Configuration check banner');
    step('mock-chat /healthz, /api/config, and web UI verified');

    // 2. Interactive walkthrough + owner-only enforcement
    const demoRes = await fetch(`${base}/api/demo/walkthrough`, { method: 'POST' });
    assert.equal(demoRes.status, 200);
    const { request_ref: ref } = await demoRes.json();
    assert.match(ref, /^apr_[0-9a-f]+$/);

    // Non-owner click must be refused (403) while leaving card open
    const nonOwnerRes = await fetch(`${base}/api/approvals/${ref}/decide`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision: 'approved', actorEmail: 'alex.rivera@example.com', actorName: 'Alex Rivera', channel: 'slack' }),
    });
    assert.equal(nonOwnerRes.status, 403);
    const nonOwnerBody = await nonOwnerRes.json();
    assert.equal(nonOwnerBody.error, 'not_owner');

    // Owner click approves the card (200)
    const ownerRes = await fetch(`${base}/api/approvals/${ref}/decide`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision: 'approved', actorEmail: cfg.ownerEmail, actorName: cfg.ownerName, channel: 'slack' }),
    });
    assert.equal(ownerRes.status, 200);

    // Second click on an already-decided card returns 409
    const duplicateRes = await fetch(`${base}/api/approvals/${ref}/decide`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision: 'denied', actorEmail: cfg.ownerEmail, actorName: cfg.ownerName, channel: 'slack' }),
    });
    assert.equal(duplicateRes.status, 409);
    step('Approval card owner-only check (403), owner approval (200), and replay guard (409) verified');

    // 3. Tool-call receipts reject raw arguments and accept SHA-256 digests
    const badReceipt = await fetch(`${base}/api/receipts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tool: 'read', arguments: { path: '~/.ssh/id_rsa' } }),
    });
    assert.equal(badReceipt.status, 400);

    const goodHash = crypto.createHash('sha256').update('{"path":"notes.md"}').digest('hex');
    const goodReceipt = await fetch(`${base}/api/receipts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        host: 'openclaw',
        tool: 'read',
        capability: 'files:read',
        decision: 'allowed',
        outcome: 'succeeded',
        duration_ms: 4,
        arguments_sha256: goodHash,
      }),
    });
    assert.equal(goodReceipt.status, 201);
    step('Tool-call receipt privacy check (rejects raw args, accepts arguments_sha256) verified');

    // 4. Kill switch toggle
    const lockRes = await fetch(`${base}/api/lock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ locked: true, via: 'portal', reason: 'E2E kill switch test' }),
    });
    assert.equal(lockRes.status, 200);
    const lockJson = await lockRes.json();
    assert.equal(lockJson.lock.locked, true);
    step('Kill switch lock flow verified');

    // 5. Run both OpenClaw (Node) and Hermes (Python) walkthrough scripts against the local inspector
    const childEnv = { ...process.env, MOCK_CHAT_URL: base };
    const ocRun = await runChild(
      process.execPath,
      [path.join(ROOT, 'openclaw-host/tasks/demo-tasks.mjs'), '--demo', '--auto-approve'],
      { env: childEnv },
    );
    assert.equal(ocRun.status, 0, `openclaw demo-tasks failed:\n${ocRun.stdout}\n${ocRun.stderr}`);
    step('openclaw-host/tasks/demo-tasks.mjs --demo --auto-approve passed');

    const pyRun = await runChild(
      'python3',
      [path.join(ROOT, 'hermes-host/tasks/run_tasks.py'), '--demo', '--auto-approve'],
      { env: childEnv },
    );
    assert.equal(pyRun.status, 0, `hermes run_tasks.py failed:\n${pyRun.stdout}\n${pyRun.stderr}`);
    step('hermes-host/tasks/run_tasks.py --demo --auto-approve passed');

    const finalState = await (await fetch(`${base}/api/state`)).json();
    assert.ok(finalState.receipts.length >= 6, 'Expected receipts from both OpenClaw and Hermes runs');
    assert.ok(finalState.steps.some((s) => Boolean(s.token)), 'Expected decoded JWT token in How this works trace');
    step(`Final inspector state verified (${finalState.approvals.length} cards, ${finalState.receipts.length} receipts, ${finalState.steps.length} steps)`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function runLiveOrgChecks() {
  loadEnv();
  if (!process.env.LUMOAUTH_ORG_ID || !process.env.LUMOAUTH_API_KEY) {
    console.log('\n• Skipping live LumoAuth Admin API checks (set LUMOAUTH_ORG_ID and LUMOAUTH_API_KEY in .env to run them).');
    return;
  }

  const cfg = getConfig({ requireApiKey: true });
  console.log(`\nRunning live LumoAuth checks against ${cfg.baseUrl} (org: ${cfg.orgId})`);

  const orgResp = await call('GET', '/admin/organization');
  const org = orgResp?.data ?? orgResp;
  assert.ok(org, 'GET /admin/organization returned empty data');
  step(`GET /admin/organization -> ${org.name ?? cfg.orgId}`);

  const agents = await list('/admin/agents');
  step(`GET /admin/agents -> ${agents.length} agent(s) in organization`);

  const logs = await call('GET', '/admin/audit-logs?eventType=agent.tool_call.reported&limit=5');
  const entries = Array.isArray(logs?.data) ? logs.data : [];
  step(`GET /admin/audit-logs?eventType=agent.tool_call.reported -> ${entries.length} recent receipt(s)`);

  const testAgentId = (process.env.SIDEKICK_TEST_AGENT_ID || '').trim();
  if (testAgentId) {
    await call('POST', `/admin/agents/${encodeURIComponent(testAgentId)}/deactivate`);
    await call('POST', `/admin/agents/${encodeURIComponent(testAgentId)}/activate`);
    step(`Kill switch round-trip (deactivate + activate) verified for ${testAgentId}`);
  }
}

async function main() {
  console.log(`Sidekick E2E walkthrough (${CHECK_ONLY ? '--check' : 'full'} mode)`);
  checkRequiredFiles();
  await runLocalFlowChecks();
  if (!CHECK_ONLY) {
    await runLiveOrgChecks();
  }
  console.log('\n✓ All Sidekick checks passed.');
}

main().catch((err) => {
  console.error(`\n✗ Walkthrough failed: ${err.message}`);
  process.exitCode = 1;
});
