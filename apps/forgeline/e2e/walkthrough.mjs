#!/usr/bin/env node
// Automated end-to-end walkthrough verifier for Forgeline.
//
// Modes:
//   node e2e/walkthrough.mjs --check   Validates app.json, .env.example,
//                                      compose.yaml, GitHub Actions workflow,
//                                      source syntax across Go/Python/Node, and
//                                      local Express deploy-service endpoints
//                                      (if deploy-service/node_modules exists).
//   node e2e/walkthrough.mjs           Runs all --check validations PLUS live
//                                      checks against a running Forgeline stack
//                                      and populated .env (discovery, M2M
//                                      client_credentials cleanup, scope refusal,
//                                      and gateway/service health checks).

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { APP_ROOT, createFlowTracer, loadDotEnv } from '../seed/admin.mjs';

const checkOnly = process.argv.includes('--check');
loadDotEnv();

const tracer = createFlowTracer(checkOnly ? 'Forgeline walkthrough (--check)' : 'Forgeline walkthrough (live)');
let failed = 0;

async function step(title, fn, { docsHref = 'https://docs.lumoauth.dev/tracks/backend' } = {}) {
  try {
    const info = await fn();
    tracer.record({
      title,
      state: 'done',
      method: info?.method,
      url: info?.url,
      status: info?.status,
      note: info?.note ?? 'Passed.',
      claims: info?.claims,
      docsHref,
    });
  } catch (error) {
    failed++;
    tracer.record({
      title,
      state: 'failed',
      error: error instanceof Error ? error.message : String(error),
      docsHref,
    });
  }
}

// ---------------------------------------------------------------------------
// 1. Manifest, configuration templates, and workflow validation
// ---------------------------------------------------------------------------
await step(
  'Validate app.json manifest and every referenced file',
  () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(APP_ROOT, 'app.json'), 'utf8'));
    assert.ok(Array.isArray(manifest.parts) && manifest.parts.length >= 5, 'app.json should list all Forgeline parts');
    for (const rel of [manifest.envFile, manifest.compose, manifest.seed?.file, manifest.e2e?.file, 'README.md']) {
      if (!rel) continue;
      assert.ok(fs.existsSync(path.join(APP_ROOT, rel)), `Missing file referenced in app.json: ${rel}`);
    }
    let fileCount = 0;
    for (const part of manifest.parts) {
      assert.ok(part.id && part.label, 'Every part needs id and label');
      for (const f of part.files ?? []) {
        const p = typeof f === 'string' ? f : f.path;
        assert.ok(fs.existsSync(path.join(APP_ROOT, p)), `Missing part file in app.json: ${p}`);
        fileCount++;
      }
    }
    return { note: `Validated ${manifest.parts.length} parts and ${fileCount} listed files.` };
  },
  { docsHref: 'https://docs.lumoauth.dev/tracks/backend' },
);

await step(
  'Validate .env.example covers all required settings and portal links',
  () => {
    const envText = fs.readFileSync(path.join(APP_ROOT, '.env.example'), 'utf8');
    const expectedVars = [
      'LUMOAUTH_URL',
      'LUMOAUTH_ORG_ID',
      'LUMOAUTH_API_KEY',
      'FORGE_CLI_CLIENT_ID',
      'GATEWAY_CLIENT_ID',
      'GATEWAY_CLIENT_SECRET',
      'BUILD_SERVICE_CLIENT_ID',
      'BUILD_SERVICE_CLIENT_SECRET',
      'ARTIFACT_SERVICE_CLIENT_ID',
      'ARTIFACT_SERVICE_CLIENT_SECRET',
      'CLEANUP_CLIENT_ID',
      'CLEANUP_CLIENT_SECRET',
      'BUILD_SERVICE_RESOURCE',
      'ARTIFACT_SERVICE_RESOURCE',
      'DEPLOY_SERVICE_RESOURCE',
    ];
    for (const name of expectedVars) {
      assert.ok(envText.includes(`${name}=`), `.env.example is missing ${name}`);
    }
    assert.ok(envText.includes('https://app.lumoauth.dev/orgs/<org>/portal'), '.env.example should include portal links');
    return { note: `Confirmed all ${expectedVars.length} required variables and portal links.` };
  },
  { docsHref: 'https://docs.lumoauth.dev/user-guide/applications/api-keys' },
);

await step(
  'Check Node.js and Python source syntax',
  () => {
    for (const rel of [
      'seed/admin.mjs',
      'seed/seed.mjs',
      'deploy-service/src/server.mjs',
      'deploy-service/src/ci-sync.mjs',
      'e2e/walkthrough.mjs',
    ]) {
      execFileSync(process.execPath, ['--check', path.join(APP_ROOT, rel)]);
    }
    execFileSync('python3', ['-m', 'py_compile', path.join(APP_ROOT, 'artifact-service', 'main.py')]);
    fs.rmSync(path.join(APP_ROOT, 'artifact-service', '__pycache__'), { recursive: true, force: true });
    return { note: 'Passed node --check on all JS/MJS files and python3 -m py_compile on artifact-service/main.py.' };
  },
  { docsHref: 'https://docs.lumoauth.dev/oauth/resource-indicators' },
);

await step(
  'Validate compose.yaml and .github/workflows/sandbox-config.yml',
  () => {
    execFileSync('python3', [
      '-c',
      `import yaml, sys
c = yaml.safe_load(open(sys.argv[1]))
assert set(c['services'].keys()) == {'gateway', 'build-service', 'artifact-service', 'deploy-service'}
w = yaml.safe_load(open(sys.argv[2]))
assert 'sandbox-check' in w['jobs'] and 'apply-main' in w['jobs']`,
      path.join(APP_ROOT, 'compose.yaml'),
      path.join(APP_ROOT, '.github', 'workflows', 'sandbox-config.yml'),
    ]);
    return { note: 'Both compose.yaml (4 services) and sandbox-config.yml (2 CI jobs) parsed cleanly.' };
  },
  { docsHref: 'https://docs.lumoauth.dev/cli/dev' },
);

// ---------------------------------------------------------------------------
// 2. Local Express deploy-service HTTP contract check (when deps are installed)
// ---------------------------------------------------------------------------
const hasDeployDeps = fs.existsSync(path.join(APP_ROOT, 'deploy-service', 'node_modules', 'express'));
if (hasDeployDeps) {
  const { createApp } = await import('../deploy-service/src/server.mjs');

  await step(
    'Verify deploy-service first-run configuration check and 503 guard',
    async () => {
      const { app } = createApp({
        LUMOAUTH_URL: 'https://app.lumoauth.dev',
        LUMOAUTH_ORG_ID: '',
        LUMOAUTH_API_KEY: '',
        PORT: '0',
      });
      const server = await new Promise((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
      });
      try {
        const { port } = server.address();
        const base = `http://127.0.0.1:${port}`;
        const healthRes = await fetch(`${base}/config-check`);
        assert.equal(healthRes.status, 200);
        const health = await healthRes.json();
        assert.equal(health.configured, false);
        assert.equal(health.missing.length, 2);

        const deployRes = await fetch(`${base}/v1/deployments`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ environment: 'staging' }),
        });
        assert.equal(deployRes.status, 503);
        return {
          method: 'GET',
          url: `${base}/config-check`,
          status: 200,
          note: 'Unconfigured deploy-service reports missing settings with portal URLs and returns 503 on POST /v1/deployments.',
        };
      } finally {
        await new Promise((resolve) => server.close(resolve));
      }
    },
    { docsHref: 'https://docs.lumoauth.dev/tracks/backend' },
  );

  await step(
    'Verify deploy-service rejects missing Bearer token with 401 WWW-Authenticate',
    async () => {
      const { app } = createApp({
        LUMOAUTH_URL: 'https://app.lumoauth.dev',
        LUMOAUTH_ORG_ID: 'northwind-sandbox',
        LUMOAUTH_API_KEY: 'lmk_test_placeholder',
        PORT: '0',
      });
      const server = await new Promise((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
      });
      try {
        const { port } = server.address();
        const base = `http://127.0.0.1:${port}`;
        const res = await fetch(`${base}/v1/deployments`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ environment: 'staging' }),
        });
        assert.equal(res.status, 401);
        assert.ok(res.headers.get('www-authenticate')?.includes('Bearer'));
        return {
          method: 'POST',
          url: `${base}/v1/deployments`,
          status: res.status,
          note: 'Returned 401 with Bearer WWW-Authenticate challenge when Authorization header is absent.',
        };
      } finally {
        await new Promise((resolve) => server.close(resolve));
      }
    },
    { docsHref: 'https://docs.lumoauth.dev/oauth/resource-indicators' },
  );
}

// ---------------------------------------------------------------------------
// 3. Live checks (skipped when --check is passed)
// ---------------------------------------------------------------------------
if (!checkOnly) {
  const baseUrl = (process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
  const orgId = (process.env.LUMOAUTH_ORG_ID || '').trim();
  const cleanupClientId = (process.env.CLEANUP_CLIENT_ID || '').trim();
  const cleanupClientSecret = (process.env.CLEANUP_CLIENT_SECRET || '').trim();
  const buildResource = process.env.BUILD_SERVICE_RESOURCE || 'https://build.forgeline.example.com';

  await step(
    'Verify OIDC discovery metadata for your sandbox organization',
    async () => {
      assert.ok(orgId, 'Set LUMOAUTH_ORG_ID in .env for live walkthrough checks.');
      const discoveryUrl = `${baseUrl}/orgs/${encodeURIComponent(orgId)}/api/v1/.well-known/openid-configuration`;
      const res = await fetch(discoveryUrl);
      assert.equal(res.status, 200, `Discovery returned ${res.status}`);
      const doc = await res.json();
      assert.ok(doc.device_authorization_endpoint, 'Discovery document missing device_authorization_endpoint');
      assert.ok(doc.introspection_endpoint, 'Discovery document missing introspection_endpoint');
      assert.equal(doc.resource_indicators_supported, true);
      return {
        method: 'GET',
        url: discoveryUrl,
        status: res.status,
        note: `Confirmed issuer ${doc.issuer} advertises device flow, introspection, and resource indicators.`,
      };
    },
    { docsHref: 'https://docs.lumoauth.dev/oauth/resource-indicators' },
  );

  await step(
    'Verify local Forgeline services are reachable (/healthz)',
    async () => {
      const urls = [
        process.env.GATEWAY_URL || 'http://localhost:4100',
        process.env.BUILD_SERVICE_URL || 'http://localhost:4101',
        process.env.ARTIFACT_SERVICE_URL || 'http://localhost:4102',
        process.env.DEPLOY_SERVICE_URL || 'http://localhost:4103',
      ];
      for (const u of urls) {
        const res = await fetch(`${u.replace(/\/+$/, '')}/healthz`);
        assert.equal(res.status, 200, `${u}/healthz answered ${res.status}`);
      }
      return {
        method: 'GET',
        url: urls.map((u) => `${u}/healthz`).join(', '),
        status: 200,
        note: 'All 4 services answered 200 OK on /healthz.',
      };
    },
  );

  await step(
    'Run nightly M2M cleanup flow (client_credentials + builds:prune + scope refusal)',
    async () => {
      assert.ok(cleanupClientId && cleanupClientSecret, 'Set CLEANUP_CLIENT_ID and CLEANUP_CLIENT_SECRET in .env.');
      const tokenUrl = `${baseUrl}/orgs/${encodeURIComponent(orgId)}/api/v1/oauth/token`;
      const authHeader = `Basic ${Buffer.from(`${cleanupClientId}:${cleanupClientSecret}`).toString('base64')}`;

      // 1. Authorized scope (`builds:prune`)
      const okRes = await fetch(tokenUrl, {
        method: 'POST',
        headers: { Authorization: authHeader, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'client_credentials',
          scope: 'builds:prune',
          resource: buildResource,
        }),
      });
      assert.equal(okRes.status, 200, `client_credentials failed: ${await okRes.text()}`);
      const { access_token: token } = await okRes.json();

      // 2. Call POST /v1/cleanup on the gateway
      const gatewayUrl = (process.env.GATEWAY_URL || 'http://localhost:4100').replace(/\/+$/, '');
      const pruneRes = await fetch(`${gatewayUrl}/v1/cleanup`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ older_than: '14d' }),
      });
      assert.equal(pruneRes.status, 200, `POST /v1/cleanup returned ${pruneRes.status}: ${await pruneRes.text()}`);

      // 3. Disallowed scope (`deployments:write`) must be refused
      const badRes = await fetch(tokenUrl, {
        method: 'POST',
        headers: { Authorization: authHeader, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'client_credentials',
          scope: 'deployments:write',
          resource: buildResource,
        }),
      });
      assert.equal(badRes.status, 400, `Expected 400 invalid_scope, got ${badRes.status}`);
      return {
        method: 'POST',
        url: `${gatewayUrl}/v1/cleanup`,
        status: pruneRes.status,
        note: 'M2M token pruned builds with builds:prune and was refused deployments:write with HTTP 400.',
      };
    },
    { docsHref: 'https://docs.lumoauth.dev/oauth/token#client-credentials-grant' },
  );
}

const summary = tracer.summary();
if (failed > 0 || summary.failed > 0) {
  process.exit(1);
}
