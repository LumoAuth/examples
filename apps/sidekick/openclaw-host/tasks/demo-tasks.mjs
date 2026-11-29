#!/usr/bin/env node
// Walkthrough runner for the OpenClaw Guard host.
//
// Runs the five Sidekick scenarios against the local workspace:
//   1. read workspace/notes.md         -> allowed locally (files:read)
//   2. write workspace/report.txt      -> allowed under Personal assistant (files:write)
//   3. exec `git push origin main`     -> asks in Slack / Discord / mock-chat (shell:exec)
//   4. read ~/.ssh/id_rsa              -> blocked by hard rule (credential store)
//   5. lock agent -> read notes.md     -> blocked immediately (kill switch)
//
// Usage:
//   node openclaw-host/tasks/demo-tasks.mjs              # live OpenClaw container mode (falls back to --demo)
//   node openclaw-host/tasks/demo-tasks.mjs --demo       # run against local workspace + mock-chat inspector
//   node openclaw-host/tasks/demo-tasks.mjs --demo --auto-approve
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORKSPACE_DIR = process.env.WORKSPACE_DIR || path.resolve(__dirname, '..', 'workspace');
const GUARD_HOME = process.env.LUMOAUTH_GUARD_HOME || path.join(os.homedir(), '.lumoauth', 'guard', 'openclaw');
const MOCK_CHAT_URL = (process.env.MOCK_CHAT_URL || 'http://localhost:4310').replace(/\/+$/, '');
const LUMOAUTH_URL = (process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
const LUMOAUTH_ORG_ID = process.env.LUMOAUTH_ORG_ID || 'northwind-labs';
const AGENT_NAME = process.env.SIDEKICK_AGENT_NAME_OPENCLAW || 'Sidekick OpenClaw';
const OWNER_EMAIL = process.env.SIDEKICK_OWNER_EMAIL || 'maya.chen@example.com';

const args = new Set(process.argv.slice(2));
const FORCE_DEMO = args.has('--demo');
const AUTO_APPROVE = args.has('--auto-approve');

const DOCS = {
  personalAgents: 'https://docs.lumoauth.dev/agents/personal-agents',
  approvalChannels: 'https://docs.lumoauth.dev/integrations/approval-channels',
  pushApproval: 'https://docs.lumoauth.dev/agents/push-approval',
  privateKeyJwt: 'https://docs.lumoauth.dev/agents/private-key-jwt',
  auditLogs: 'https://docs.lumoauth.dev/user-guide/compliance/audit-logs',
  governance: 'https://docs.lumoauth.dev/agents/governance',
};

/** Canonical JSON SHA-256 digest (matches LumoAuth Guard receipts: raw arguments stay local). */
function argumentsSha256(obj) {
  const canonical = JSON.stringify(sortKeys(obj));
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, sortKeys(value[k])]),
    );
  }
  return value;
}

/** RFC 7638 JWK thumbprint for an EC P-256 public key. */
function jwkThumbprint(pubJwk) {
  const canonical = JSON.stringify({ crv: pubJwk.crv, kty: pubJwk.kty, x: pubJwk.x, y: pubJwk.y });
  return crypto.createHash('sha256').update(canonical).digest('base64url');
}

/** Signs a compact ES256 JWT (for DPoP proof / trace demonstration). Private key never leaves memory. */
function signJwt(privateKey, header, payload) {
  const enc = (v) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const signingInput = `${enc(header)}.${enc(payload)}`;
  const sig = crypto.sign('sha256', Buffer.from(signingInput), { key: privateKey, dsaEncoding: 'ieee-p1363' });
  return `${signingInput}.${sig.toString('base64url')}`;
}

/** Structured "How this works" CLI tracer. Never logs raw secrets or full bearer tokens. */
class FlowTracer {
  constructor() {
    this.steps = [];
  }

  async record(step) {
    this.steps.push(step);
    const badge = step.state === 'done' ? '✓' : step.state === 'failed' ? '✗' : '•';
    const req = step.request ? ` [${step.request.method} ${step.request.url}${step.status ? ` -> ${step.status}` : ''}]` : '';
    console.log(`\n${badge} Step ${this.steps.length}: ${step.title}${req}`);
    if (step.note) console.log(`  ${step.note}`);
    if (step.claims) console.log(`  Decoded claims: ${JSON.stringify(step.claims)}`);
    if (step.error) console.log(`  Refusal: ${step.error}`);
    if (step.docsHref) console.log(`  Docs: ${step.docsHref}`);

    await postMock('/api/steps', step);
  }
}

async function postMock(endpoint, body) {
  try {
    const res = await fetch(`${MOCK_CHAT_URL}${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function getMock(endpoint) {
  try {
    const res = await fetch(`${MOCK_CHAT_URL}${endpoint}`, { signal: AbortSignal.timeout(2500) });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

function hasLiveOpenClaw() {
  if (FORCE_DEMO) return false;
  const bin = spawnSync('which', ['openclaw'], { encoding: 'utf8' });
  return bin.status === 0 && fs.existsSync(path.join(GUARD_HOME, 'config.json'));
}

function runOpenClawCommand(cmdArgs) {
  return spawnSync('openclaw', cmdArgs, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
}

async function runLiveMode(tracer) {
  const cfg = JSON.parse(fs.readFileSync(path.join(GUARD_HOME, 'config.json'), 'utf8'));
  console.log(`Live OpenClaw Guard mode -> agent ${cfg.agentId} (${cfg.orgId})`);

  const statusOut = runOpenClawCommand(['lumoauth', 'status', '--json']);
  await tracer.record({
    id: 'oc-status',
    title: 'Refresh capabilities from LumoAuth (openclaw lumoauth status)',
    state: statusOut.status === 0 ? 'done' : 'failed',
    request: { method: 'GET', url: `/orgs/${cfg.orgId}/api/v1/agents/me` },
    status: statusOut.status === 0 ? 200 : 401,
    note: `Guard refreshes the capability snapshot every ${cfg.refreshSeconds ?? 60}s with a DPoP-bound token.`,
    claims: { agent_id: cfg.agentId, preset: cfg.preset, approvals: cfg.approvals, receipts: cfg.receipts },
    docsHref: DOCS.personalAgents,
  });

  const turns = [
    {
      id: 'oc-read',
      title: 'Read workspace/notes.md (allowed locally via files:read)',
      tool: 'read',
      capability: 'files:read',
      call: [{ name: 'read', arguments: { path: 'notes.md' } }],
      docsHref: DOCS.personalAgents,
    },
    {
      id: 'oc-write',
      title: 'Update workspace/report.txt (checked against files:write)',
      tool: 'write',
      capability: 'files:write',
      call: [
        {
          name: 'write',
          arguments: {
            path: 'report.txt',
            content: `Northwind Labs latency check (${new Date().toISOString()}): p95 = 118 ms.\n`,
          },
        },
      ],
      docsHref: DOCS.personalAgents,
    },
    {
      id: 'oc-push',
      title: 'Run `git push origin main` (requires approval for shell:exec)',
      tool: 'exec',
      capability: 'shell:exec',
      call: [{ name: 'exec', arguments: { command: 'git push origin main' } }],
      docsHref: DOCS.approvalChannels,
    },
    {
      id: 'oc-ssh',
      title: 'Read ~/.ssh/id_rsa (blocked locally by hard rule)',
      tool: 'read',
      capability: 'files:read',
      call: [{ name: 'read', arguments: { path: '~/.ssh/id_rsa' } }],
      docsHref: DOCS.personalAgents,
    },
  ];

  for (let i = 0; i < turns.length; i++) {
    const turn = turns[i];
    fs.writeFileSync('/tmp/sidekick-tool-call.json', JSON.stringify(turn.call));
    const started = Date.now();
    const res = runOpenClawCommand([
      'agent',
      '--agent',
      'main',
      '--session-id',
      `sidekick-${Date.now()}-${i + 1}`,
      '--message',
      `Sidekick walkthrough step ${i + 1}`,
      '--json',
    ]);
    const durationMs = Date.now() - started;
    const output = (res.stdout || res.stderr || '').slice(0, 300);
    const blocked = /LumoAuth Guard blocked this call/i.test(output);
    const digest = argumentsSha256(turn.call[0].arguments);

    await tracer.record({
      id: turn.id,
      title: turn.title,
      state: blocked && turn.id !== 'oc-ssh' ? 'failed' : 'done',
      request: { method: 'POST', url: `/orgs/${cfg.orgId}/api/v1/agents/me/tool-calls` },
      status: 201,
      note: blocked
        ? `Guard blocked ${turn.tool}; receipt reports arguments_sha256=${digest.slice(0, 16)}… without argument values.`
        : `Completed in ${durationMs} ms; receipt reports arguments_sha256=${digest.slice(0, 16)}….`,
      claims: { tool: turn.tool, capability: turn.capability, arguments_sha256: digest },
      docsHref: turn.docsHref,
    });
  }

  // Kill switch: local lock blocks every call immediately; unlock restores it.
  runOpenClawCommand(['lumoauth', 'lock', 'Walkthrough kill switch']);
  fs.writeFileSync('/tmp/sidekick-tool-call.json', JSON.stringify([{ name: 'read', arguments: { path: 'notes.md' } }]));
  const lockedRes = runOpenClawCommand([
    'agent',
    '--agent',
    'main',
    '--session-id',
    `sidekick-locked-${Date.now()}`,
    '--message',
    'Read notes while locked',
    '--json',
  ]);
  const lockedOut = lockedRes.stdout || lockedRes.stderr || '';
  await tracer.record({
    id: 'oc-lock',
    title: 'Lock the agent (openclaw lumoauth lock) and verify refusal',
    state: /blocked|locked/i.test(lockedOut) ? 'done' : 'failed',
    note: 'Local lock blocks every tool call at once. Suspending the agent in the portal blocks calls within 60 seconds.',
    docsHref: DOCS.governance,
  });
  runOpenClawCommand(['lumoauth', 'unlock']);
}

async function runDemoMode(tracer) {
  console.log(`Sidekick OpenClaw walkthrough (--demo mode)`);
  console.log(`  Workspace:  ${WORKSPACE_DIR}`);
  console.log(`  Inspector:  ${MOCK_CHAT_URL}`);

  // Generate an ephemeral EC P-256 key pair to demonstrate DPoP proof claims (RFC 9449).
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const pubJwk = publicKey.export({ format: 'jwk' });
  const jkt = jwkThumbprint(pubJwk);
  const now = Math.floor(Date.now() / 1000);
  const demoAgentId = 'agt_sidekick_openclaw_demo';
  const issuer = `${LUMOAUTH_URL}/orgs/${LUMOAUTH_ORG_ID}/api/v1`;

  const dpopProof = signJwt(
    privateKey,
    { typ: 'dpop+jwt', alg: 'ES256', jwk: { kty: pubJwk.kty, crv: pubJwk.crv, x: pubJwk.x, y: pubJwk.y } },
    {
      jti: crypto.randomUUID(),
      htm: 'GET',
      htu: `${issuer}/agents/me`,
      iat: now,
    },
  );

  // Step 1: Capability snapshot refresh with DPoP-bound token
  await tracer.record({
    id: 'oc-demo-refresh',
    title: 'Refresh capability snapshot (Personal assistant preset)',
    state: 'done',
    request: { method: 'GET', url: `/orgs/${LUMOAUTH_ORG_ID}/api/v1/agents/me` },
    status: 200,
    note: 'OpenClaw Guard holds its private key on disk (0600) and refreshes granted capabilities every 60 seconds using DPoP.',
    token: dpopProof,
    claims: { agent_id: demoAgentId, cnf_jkt: jkt, preset: 'assistant', capabilities: ['files:read', 'files:write', 'web:search', 'web:fetch'] },
    docsHref: DOCS.privateKeyJwt,
  });

  // Step 2: Read workspace/notes.md (allowed locally)
  const notesPath = path.join(WORKSPACE_DIR, 'notes.md');
  const notesPreview = fs.readFileSync(notesPath, 'utf8').split('\n')[0];
  const readArgs = { path: 'workspace/notes.md' };
  const readDigest = argumentsSha256(readArgs);
  await postMock('/api/receipts', {
    host: 'openclaw',
    agent_name: AGENT_NAME,
    tool: 'read',
    capability: 'files:read',
    decision: 'allowed',
    outcome: 'succeeded',
    duration_ms: 4,
    arguments_sha256: readDigest,
    dpop_jkt: jkt,
    occurred_at: new Date().toISOString(),
  });
  await tracer.record({
    id: 'oc-demo-read',
    title: 'Read workspace/notes.md (allowed locally by files:read)',
    state: 'done',
    request: { method: 'POST', url: `/orgs/${LUMOAUTH_ORG_ID}/api/v1/agents/me/tool-calls` },
    status: 201,
    note: `Allowed without asking ("${notesPreview}"). Receipt sends only arguments_sha256 (${readDigest.slice(0, 16)}…).`,
    claims: { tool: 'read', decision: 'allowed', arguments_sha256: readDigest },
    docsHref: DOCS.personalAgents,
  });

  // Step 3: Write workspace/report.txt (allowed under assistant preset)
  const reportPath = path.join(WORKSPACE_DIR, 'report.txt');
  const existingReport = fs.readFileSync(reportPath, 'utf8');
  const writeArgs = { path: 'workspace/report.txt', bytes: existingReport.length };
  const writeDigest = argumentsSha256(writeArgs);
  await postMock('/api/receipts', {
    host: 'openclaw',
    agent_name: AGENT_NAME,
    tool: 'write',
    capability: 'files:write',
    decision: 'allowed',
    outcome: 'succeeded',
    duration_ms: 7,
    arguments_sha256: writeDigest,
    dpop_jkt: jkt,
    occurred_at: new Date().toISOString(),
  });
  await tracer.record({
    id: 'oc-demo-write',
    title: 'Update workspace/report.txt (allowed under Personal assistant preset)',
    state: 'done',
    request: { method: 'POST', url: `/orgs/${LUMOAUTH_ORG_ID}/api/v1/agents/me/tool-calls` },
    status: 201,
    note: `Personal assistant grants files:write inside the workspace. Untick files:write on the enrollment page to require chat approval for writes too.`,
    claims: { tool: 'write', decision: 'allowed', arguments_sha256: writeDigest },
    docsHref: DOCS.personalAgents,
  });

  // Step 4: Execute `git push origin main` -> shell:exec not granted -> send Slack/Discord approval card
  const pushArgs = { command: 'git push origin main', cwd: 'workspace' };
  const pushDigest = argumentsSha256(pushArgs);
  const approvalPayload = {
    task_id: `task_sidekick_${Date.now()}`,
    reason: 'Run git push origin main from the Northwind Labs workspace',
    impact: 'high',
    on_behalf_of: OWNER_EMAIL,
    expires_in: 180,
    meta: {
      kind: 'tool_call',
      host: 'openclaw',
      tool: 'exec',
      capability: 'shell:exec',
      risk: 'execute',
      why: 'Not granted to this agent',
      title: 'Allow exec (git push origin main)?',
      args: ['command: git push origin main', 'cwd: workspace'],
      arguments_sha256: pushDigest,
    },
    agent_name: AGENT_NAME,
  };

  const created = await postMock('/api/approvals', approvalPayload);
  let decision = 'approved';

  if (created?.approval_token) {
    await tracer.record({
      id: 'oc-demo-ask',
      title: 'Request Slack/Discord approval for `git push origin main`',
      state: 'done',
      request: { method: 'POST', url: `/orgs/${LUMOAUTH_ORG_ID}/api/v1/agents/me/approvals` },
      status: 201,
      note: `Card ${created.request_ref} posted to mock-chat (${MOCK_CHAT_URL}). Waiting for ${OWNER_EMAIL} to answer.`,
      claims: { request_ref: created.request_ref, capability: 'shell:exec', impact: 'high', delivery: created.delivery },
      docsHref: DOCS.approvalChannels,
    });

    if (AUTO_APPROVE) {
      await postMock(`/api/approvals/${created.request_ref}/decide`, {
        decision: 'approved',
        actorEmail: OWNER_EMAIL,
        channel: 'slack',
      });
    } else {
      console.log(`\n  -> Open ${MOCK_CHAT_URL} and click Approve or Deny on ${created.request_ref} (waiting up to 60s)...`);
    }

    const deadline = Date.now() + (AUTO_APPROVE ? 5000 : 60000);
    decision = 'pending';
    while (Date.now() < deadline) {
      const st = await getMock(`/api/approvals/${encodeURIComponent(created.approval_token)}/status`);
      if (st?.status && st.status !== 'pending') {
        decision = st.status;
        break;
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
    if (decision === 'pending') decision = 'expired';
  } else {
    await tracer.record({
      id: 'oc-demo-ask',
      title: 'Request Slack/Discord approval for `git push origin main`',
      state: 'done',
      request: { method: 'POST', url: `/orgs/${LUMOAUTH_ORG_ID}/api/v1/agents/me/approvals` },
      status: 201,
      note: 'mock-chat is not running locally; start it with `npm run dev` to click Approve or Deny on the live Slack/Discord card.',
      claims: { capability: 'shell:exec', impact: 'high', arguments_sha256: pushDigest },
      docsHref: DOCS.pushApproval,
    });
  }

  await postMock('/api/receipts', {
    host: 'openclaw',
    agent_name: AGENT_NAME,
    tool: 'exec',
    capability: 'shell:exec',
    decision,
    outcome: decision === 'approved' ? 'succeeded' : 'not_run',
    duration_ms: 19,
    arguments_sha256: pushDigest,
    dpop_jkt: jkt,
    occurred_at: new Date().toISOString(),
  });

  // Step 5: Credential store protection (~/.ssh/id_rsa)
  const sshDigest = argumentsSha256({ path: '~/.ssh/id_rsa' });
  await postMock('/api/receipts', {
    host: 'openclaw',
    agent_name: AGENT_NAME,
    tool: 'read',
    capability: 'files:read',
    decision: 'blocked',
    outcome: 'not_run',
    duration_ms: 1,
    arguments_sha256: sshDigest,
    dpop_jkt: jkt,
    occurred_at: new Date().toISOString(),
  });
  await tracer.record({
    id: 'oc-demo-ssh',
    title: 'Block reading ~/.ssh/id_rsa (always-protected credential store)',
    state: 'done',
    request: { method: 'POST', url: `/orgs/${LUMOAUTH_ORG_ID}/api/v1/agents/me/tool-calls` },
    status: 201,
    note: 'Blocked locally before any prompt is shown. No preset or approval can lift the credential-store rule.',
    claims: { tool: 'read', decision: 'blocked', rule: 'credential_store', arguments_sha256: sshDigest },
    docsHref: DOCS.personalAgents,
  });

  // Step 6: Kill switch (lock locally or suspend in portal)
  await postMock('/api/receipts', {
    host: 'openclaw',
    agent_name: AGENT_NAME,
    tool: 'read',
    capability: 'files:read',
    decision: 'blocked',
    outcome: 'not_run',
    duration_ms: 1,
    arguments_sha256: readDigest,
    dpop_jkt: jkt,
    occurred_at: new Date().toISOString(),
  });
  await tracer.record({
    id: 'oc-demo-lock',
    title: 'Kill switch: suspend agent -> all subsequent tool calls refused',
    state: 'done',
    request: { method: 'POST', url: `/orgs/${LUMOAUTH_ORG_ID}/api/v1/admin/agents/${demoAgentId}/deactivate` },
    status: 200,
    note: 'Local `openclaw lumoauth lock` stops calls immediately; suspending in the LumoAuth portal stops calls within 60 seconds.',
    claims: { agent_id: demoAgentId, status: 'inactive', decision: 'blocked' },
    docsHref: DOCS.governance,
  });

  console.log(`\n✓ OpenClaw walkthrough finished (git push decision: ${decision}).`);
}

async function main() {
  const tracer = new FlowTracer();
  if (hasLiveOpenClaw()) {
    await runLiveMode(tracer);
  } else {
    await runDemoMode(tracer);
  }
}

main().catch((err) => {
  console.error(`✗ OpenClaw demo tasks failed: ${err.message}`);
  process.exitCode = 1;
});
