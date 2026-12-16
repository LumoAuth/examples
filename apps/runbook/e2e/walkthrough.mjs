#!/usr/bin/env node
// End-to-end walkthrough verification for Runbook.
//
// Modes:
//   node e2e/walkthrough.mjs --check   Validates checklist, MCP client configs,
//                                      app.json, .env.example, webhook HMAC
//                                      verification, setup screen and local
//                                      Express endpoints without calling LumoAuth.
//   node e2e/walkthrough.mjs           Runs the local checks, then the checklist
//                                      against your sandbox organization with a
//                                      scripted MCP client (e2e/live.mjs), and the
//                                      sample app in a browser. No model runs.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { APP_ROOT, createFlowTracer, loadEnv } from '../seed/admin.mjs';

const checkOnly = process.argv.includes('--check');
loadEnv([path.join(APP_ROOT, 'sample-app', '.env'), path.join(APP_ROOT, '.env')]);

const tracer = createFlowTracer(checkOnly ? 'Runbook walkthrough (--check)' : 'Runbook walkthrough (live)');
let failed = 0;

async function step(title, fn, { docsHref = 'https://docs.lumoauth.dev/mcp-server' } = {}) {
  try {
    const info = await fn();
    tracer.record({
      title,
      state: 'done',
      method: info?.method,
      url: info?.url,
      status: info?.status,
      note: info?.note ?? 'Passed.',
      docsHref,
    });
  } catch (err) {
    failed++;
    tracer.record({
      title,
      state: 'failed',
      error: err instanceof Error ? err.message : String(err),
      docsHref,
    });
  }
}

// ---------------------------------------------------------------------------
// 1. Validate onboarding checklist, spec, MCP client configs and manifest
// ---------------------------------------------------------------------------
let spec;
await step('Validate checklist/customer-spec.json and ONBOARDING_CHECKLIST.md', () => {
  spec = JSON.parse(fs.readFileSync(path.join(APP_ROOT, 'checklist', 'customer-spec.json'), 'utf8'));
  const md = fs.readFileSync(path.join(APP_ROOT, 'checklist', 'ONBOARDING_CHECKLIST.md'), 'utf8');

  assert.equal(spec.application.name, 'Acme Logistics Portal');
  assert.equal(spec.application.isConfidential, true);
  assert.deepEqual(
    spec.roles.map((r) => r.slug),
    ['customer-admin', 'customer-editor', 'customer-viewer'],
  );
  assert.deepEqual(spec.webhook.events, ['user.created', 'organization.member.added']);

  for (const requiredTool of ['whoami', 'create_application', 'create_role', 'create_webhook', 'send_password_reset', 'list_audit_logs']) {
    assert.ok(md.includes(requiredTool), `ONBOARDING_CHECKLIST.md should mention ${requiredTool}`);
  }
  return {
    note: `Verified 1 application, ${spec.roles.length} roles, 2 webhook events and required MCP tool names.`,
  };
}, { docsHref: 'https://docs.lumoauth.dev/mcp-server/tools' });

await step('Validate MCP client configs (Claude Code, Cursor, VS Code) and installer', () => {
  const claude = JSON.parse(fs.readFileSync(path.join(APP_ROOT, 'client-config', 'claude-code.mcp.json'), 'utf8'));
  const cursor = JSON.parse(fs.readFileSync(path.join(APP_ROOT, 'client-config', 'cursor.mcp.json'), 'utf8'));
  const vscode = JSON.parse(fs.readFileSync(path.join(APP_ROOT, 'client-config', 'vscode.mcp.json'), 'utf8'));

  assert.equal(claude.mcpServers.lumoauth.url, 'https://app.lumoauth.dev/mcp');
  assert.equal(claude.mcpServers.lumoauth.type, 'http');
  assert.equal(cursor.mcpServers.lumoauth.url, 'https://app.lumoauth.dev/mcp');
  assert.equal(vscode.servers.lumoauth.url, 'https://app.lumoauth.dev/mcp');
  assert.equal(vscode.servers.lumoauth.type, 'http');

  execFileSync('sh', ['-n', path.join(APP_ROOT, 'client-config', 'install-skill.sh')]);
  return { note: 'All three MCP client configs point to https://app.lumoauth.dev/mcp and install-skill.sh passes sh -n.' };
});

await step('Validate app.json manifest and referenced files', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(APP_ROOT, 'app.json'), 'utf8'));
  for (const rel of [manifest.envFile, manifest.compose, manifest.seed?.file, manifest.e2e?.file, 'README.md']) {
    if (!rel) continue;
    assert.ok(fs.existsSync(path.join(APP_ROOT, rel)), `Missing file referenced in app.json: ${rel}`);
  }
  for (const part of manifest.parts ?? []) {
    for (const f of part.files ?? []) {
      const p = typeof f === 'string' ? f : f.path;
      assert.ok(fs.existsSync(path.join(APP_ROOT, p)), `Missing part file in app.json: ${p}`);
    }
  }
  return { note: `Validated ${manifest.parts.length} parts and all referenced files.` };
});

// ---------------------------------------------------------------------------
// 2. Boot sample-app locally and exercise routes, setup check & webhook HMAC
// ---------------------------------------------------------------------------
const hasSampleDeps = fs.existsSync(path.join(APP_ROOT, 'sample-app', 'node_modules', 'express'));

if (!hasSampleDeps) {
  await step('Check sample-app syntax (install sample-app deps to run local HTTP checks)', () => {
    execFileSync(process.execPath, ['--check', path.join(APP_ROOT, 'sample-app', 'server.mjs')]);
    execFileSync(process.execPath, ['--check', path.join(APP_ROOT, 'sample-app', 'verify-env.mjs')]);
    execFileSync(process.execPath, ['--check', path.join(APP_ROOT, 'seed', 'seed.mjs')]);
    return {
      note: 'Passed node --check. Run "npm --prefix sample-app install" to also exercise live Express routes.',
    };
  });
} else {
  const { createApp, signWebhookPayload } = await import('../sample-app/server.mjs');

  // 2a. First-run unconfigured mode (before coding agent writes .env)
  await step('Verify first-run configuration check when .env is incomplete', async () => {
    const { app } = createApp({
      LUMOAUTH_URL: 'https://app.lumoauth.dev',
      LUMOAUTH_ORG_ID: 'northwind-sandbox',
      PORT: '0',
    });
    const server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const { port } = server.address();
      const base = `http://127.0.0.1:${port}`;

      const healthRes = await fetch(`${base}/api/health`);
      assert.equal(healthRes.status, 200);
      const health = await healthRes.json();
      assert.equal(health.ok, true);
      assert.equal(health.fullyConfigured, false);
      assert.ok(health.missingCount >= 2);

      const pageRes = await fetch(`${base}/`);
      assert.equal(pageRes.status, 200);
      const html = await pageRes.text();
      assert.ok(html.includes('First-run configuration check'));
      assert.ok(html.includes('How this works'));
      assert.ok(html.includes('LUMOAUTH_CLIENT_ID'));

      const meRes = await fetch(`${base}/api/me`);
      assert.equal(meRes.status, 503);

      return {
        method: 'GET',
        url: `${base}/`,
        status: pageRes.status,
        note: `Rendered setup screen with ${health.missingCount} missing setting(s) and portal links.`,
      };
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  // 2b. Configured mode (after coding agent populates .env)
  await step('Verify configured Express app, requireAuth, /audit and signed webhooks', async () => {
    const testWebhookSecret = 'whsec_test_runbook_verification_secret_0123456789';
    const { app } = createApp({
      LUMOAUTH_URL: 'https://app.lumoauth.dev',
      LUMOAUTH_ORG_ID: 'northwind-sandbox',
      LUMOAUTH_CLIENT_ID: 'client_test_acme_logistics_001',
      LUMOAUTH_CLIENT_SECRET: 'secret_test_acme_logistics_001',
      LUMOAUTH_WEBHOOK_SECRET: testWebhookSecret,
      SESSION_SECRET: 'test-session-secret-with-more-than-32-characters',
      PORT: '0',
    });
    const server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const { port } = server.address();
      const base = `http://127.0.0.1:${port}`;

      // Health reports configured
      const health = await (await fetch(`${base}/api/health`)).json();
      assert.equal(health.fullyConfigured, true);
      assert.equal(health.authReady, true);

      // requireAuth() rejects unauthenticated requests with 401
      const meRes = await fetch(`${base}/api/me`);
      assert.equal(meRes.status, 401);

      // GET /audit responds gracefully when LUMOAUTH_API_KEY is omitted
      const auditRes = await fetch(`${base}/audit`);
      assert.equal(auditRes.status, 200);
      const audit = await auditRes.json();
      assert.equal(audit.eventType, 'mcp.management.tool_call');
      assert.ok(audit.portalAuditUrl.includes('/orgs/northwind-sandbox/portal/audit-logs'));

      // Webhook rejects missing signature (401)
      const bodyStr = JSON.stringify({
        event: 'user.created',
        timestamp: new Date().toISOString(),
        tenant: 'northwind-sandbox',
        data: { email: 'dana.patel@acme-logistics.example.com' },
      });
      const unsignedRes = await fetch(`${base}/webhooks/lumoauth`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-LumoAuth-Event': 'user.created' },
        body: bodyStr,
      });
      assert.equal(unsignedRes.status, 401);

      // Webhook rejects forged signature (401)
      const badSigRes = await fetch(`${base}/webhooks/lumoauth`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-LumoAuth-Event': 'user.created',
          'X-LumoAuth-Signature': 'kid=bad,t=1700000000,id=dlv_bad,v1=0000',
        },
        body: bodyStr,
      });
      assert.equal(badSigRes.status, 401);

      // Webhook accepts valid HMAC-SHA256 signature (200) and deduplicates replay
      const signed = signWebhookPayload(Buffer.from(bodyStr, 'utf8'), testWebhookSecret);
      const okRes = await fetch(`${base}/webhooks/lumoauth`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-LumoAuth-Event': 'user.created',
          'X-LumoAuth-Signature': signed.header,
        },
        body: bodyStr,
      });
      assert.equal(okRes.status, 200);
      const okJson = await okRes.json();
      assert.equal(okJson.received, true);
      assert.equal(okJson.duplicate, false);

      const replayRes = await fetch(`${base}/webhooks/lumoauth`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-LumoAuth-Event': 'user.created',
          'X-LumoAuth-Signature': signed.header,
        },
        body: bodyStr,
      });
      assert.equal(replayRes.status, 200);
      const replayJson = await replayRes.json();
      assert.equal(replayJson.duplicate, true);

      return {
        method: 'POST',
        url: `${base}/webhooks/lumoauth`,
        status: 200,
        note: 'Verified requireAuth (401), /audit (200), unsigned/forged webhook rejection (401), valid HMAC (200) and duplicate replay handling.',
      };
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  }, { docsHref: 'https://docs.lumoauth.dev/user-guide/integrations/webhooks' });
}

// ---------------------------------------------------------------------------
// 3. Live mode against your LumoAuth sandbox organization
// ---------------------------------------------------------------------------
if (!checkOnly) {
  const envFile = path.join(APP_ROOT, '.env');
  const installed = ['playwright', '@modelcontextprotocol/sdk'].every((name) => fs.existsSync(path.join(APP_ROOT, 'node_modules', name)));
  if (!fs.existsSync(envFile) || !process.env.LUMOAUTH_ORG_ID || !hasSampleDeps || !installed) {
    console.error('\nThe live walkthrough needs .env with LUMOAUTH_ORG_ID, and the packages:');
    console.error('  npm install && npm --prefix sample-app install && npx playwright install chromium');
    process.exit(1);
  }
  const { runLiveWalkthrough } = await import('./live.mjs');
  await runLiveWalkthrough({ step, spec });
}

const summary = tracer.summary();
process.exit(failed > 0 || summary.failed > 0 ? 1 : 0);
