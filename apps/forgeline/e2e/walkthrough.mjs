#!/usr/bin/env node
//   node e2e/walkthrough.mjs --check   Offline: files, settings, syntax, and the
//                                      refusals of deploy-service.
//   node e2e/walkthrough.mjs           Also plays the walkthrough of the page. It
//                                      needs a filled .env, `npm run dev` in another
//                                      terminal, Go, and Playwright
//                                      (npm install && npx playwright install chromium).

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
    assert.ok(Array.isArray(manifest.parts) && manifest.parts.length === 5, 'app.json should list all Forgeline parts');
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
      'DEPLOY_SERVICE_API_KEY',
      'GATEWAY_CLIENT_ID',
      'GATEWAY_CLIENT_SECRET',
      'CLEANUP_CLIENT_ID',
      'CLEANUP_CLIENT_SECRET',
      'BUILD_SERVICE_RESOURCE',
      'ARTIFACT_SERVICE_RESOURCE',
      'DEPLOY_SERVICE_RESOURCE',
    ];
    // The template must not carry a value that a reader has to fill in.
    for (const name of expectedVars.slice(1, 8)) {
      assert.match(envText, new RegExp(`^${name}=$`, 'm'), `${name} must be blank in .env.example`);
    }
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
      'e2e/live.mjs',
    ]) {
      execFileSync(process.execPath, ['--check', path.join(APP_ROOT, rel)]);
    }
    execFileSync('python3', ['-m', 'py_compile', path.join(APP_ROOT, 'artifact-service', 'main.py')]);
    fs.rmSync(path.join(APP_ROOT, 'artifact-service', '__pycache__'), { recursive: true, force: true });
    return { note: 'Passed node --check on all JS/MJS files and python3 -m py_compile on artifact-service/main.py.' };
  },
  { docsHref: 'https://docs.lumoauth.dev/oauth/resource-indicators' },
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
        DEPLOY_SERVICE_API_KEY: '',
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
        DEPLOY_SERVICE_API_KEY: 'lmk_test_placeholder',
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
// 3. The walkthrough
// ---------------------------------------------------------------------------
if (!checkOnly) {
  const { runLiveWalkthrough } = await import('./live.mjs');
  await runLiveWalkthrough(step);
}

const summary = tracer.summary();
process.exit(failed > 0 || summary.failed > 0 ? 1 : 0);
