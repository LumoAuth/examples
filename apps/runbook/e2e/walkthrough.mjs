#!/usr/bin/env node
// End-to-end walkthrough verification for Runbook.
//
// Modes:
//   node e2e/walkthrough.mjs --check   Validates checklist, MCP client configs,
//                                      app.json, .env.example, webhook HMAC
//                                      verification, setup screen and local
//                                      Express endpoints without calling LumoAuth.
//   node e2e/walkthrough.mjs           Runs all local checks PLUS live checks
//                                      against your LumoAuth sandbox organization
//                                      (requires .env populated by the coding agent).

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
      assert.ok(health.missingCount >= 3);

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
// 3. Live mode against the target LumoAuth sandbox organization
// ---------------------------------------------------------------------------
if (!checkOnly) {
  const baseUrl = (process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
  const orgId = (process.env.LUMOAUTH_ORG_ID || '').trim();

  await step('Verify live RFC 9728 MCP protected resource metadata', async () => {
    const prmUrl = `${baseUrl}/.well-known/oauth-protected-resource/mcp`;
    const res = await fetch(prmUrl, { headers: { Accept: 'application/json' } });
    assert.equal(res.status, 200, `Expected 200 from ${prmUrl}, got ${res.status}`);
    const data = await res.json();
    assert.ok(data.resource, 'Protected resource metadata missing "resource"');
    return {
      method: 'GET',
      url: prmUrl,
      status: res.status,
      note: `Confirmed MCP resource ${data.resource}.`,
    };
  }, { docsHref: 'https://docs.lumoauth.dev/mcp-server/access#for-client-developers' });

  await step('Run live sample-app/verify-env.mjs against sandbox organization', () => {
    assert.ok(orgId, 'Set LUMOAUTH_ORG_ID in .env before running live walkthrough.');
    execFileSync(process.execPath, [path.join(APP_ROOT, 'sample-app', 'verify-env.mjs')], {
      stdio: 'inherit',
      env: process.env,
    });
    return { note: `Live onboarding verification passed for organization "${orgId}".` };
  }, { docsHref: 'https://docs.lumoauth.dev/mcp-server/access#audit-log' });
}

const summary = tracer.summary();
process.exit(failed > 0 || summary.failed > 0 ? 1 : 0);
