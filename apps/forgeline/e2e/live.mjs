// The walkthrough of the Forgeline page: the real `forge` command in a terminal,
// and the developer's browser.

import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { APP_ROOT, api, call, list } from '../seed/admin.mjs';

const env = (name, fallback = '') => (process.env[name] || fallback).trim();
const gateway = env('GATEWAY_URL', 'http://localhost:4100').replace(/\/+$/, '');
const email = env('DEVELOPER_EMAIL', 'dev@northwind-labs.example.com');
const buildResource = env('BUILD_SERVICE_RESOURCE', 'https://build.forgeline.example.com');
const artifactResource = env('ARTIFACT_SERVICE_RESOURCE', 'https://artifacts.forgeline.example.com');

const basic = (id, secret) => `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}`;
const form = async (route, client, fields) => {
  const res = await fetch(`${api}${route}`, {
    method: 'POST',
    headers: { Authorization: basic(...client), 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(fields),
  });
  return { status: res.status, body: await res.json() };
};
const post = async (route, token, body) => {
  const res = await fetch(gateway + route, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
};

/** Answers the sign-in request on the page of LumoAuth. */
async function answer(page, link, button) {
  await page.goto(link);
  const cookies = page.getByRole('button', { name: 'Necessary only' });
  if (await cookies.count()) await cookies.first().click().catch(() => {});
  if (await page.locator('input[name=email]').count()) {
    await page.locator('input[name=email]').first().fill(email);
    await page.getByRole('button', { name: 'Continue', exact: true }).first().click();
    const password = page.locator('input[name=_password]');
    const usePassword = page.getByRole('button', { name: 'Use password' });
    await password.or(usePassword).first().waitFor();
    if (!(await password.isVisible())) await usePassword.click();
    await password.fill(env('DEVELOPER_PASSWORD'));
    await page.getByRole('button', { name: 'Sign in', exact: true }).first().click();
  }
  await page.getByRole('button', { name: button, exact: true }).click();
}

export async function runLiveWalkthrough(step) {
  const missing = [
    'LUMOAUTH_ORG_ID', 'LUMOAUTH_API_KEY', 'GATEWAY_CLIENT_ID', 'GATEWAY_CLIENT_SECRET',
    'CLEANUP_CLIENT_ID', 'CLEANUP_CLIENT_SECRET', 'DEVELOPER_PASSWORD',
  ].filter((name) => !env(name));
  if (missing.length) throw new Error(`.env has no value for ${missing.join(', ')}. Run \`npm run seed\`.`);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forgeline-'));
  const forgeBin = path.join(dir, 'forge');
  const tokenFile = path.join(dir, 'tokens.json');
  const childEnv = { ...process.env, FORGE_TOKEN_FILE: tokenFile };
  const run = (command, args, cwd) =>
    new Promise((resolve) => {
      execFile(command, args, { cwd, env: childEnv }, (error, stdout, stderr) =>
        resolve({ code: error ? (error.code ?? 1) : 0, out: stdout + stderr }));
    });
  const forge = (...args) => run(forgeBin, args, path.join(APP_ROOT, 'cli'));
  const session = () => JSON.parse(fs.readFileSync(tokenFile, 'utf8'));

  const built = await run('go', ['build', '-o', forgeBin, '.'], path.join(APP_ROOT, 'cli'));
  assert.equal(built.code, 0, built.out);
  const { chromium } = await import('playwright');
  const browser = await chromium.launch();
  const page = await browser.newPage();

  const login = (button) =>
    new Promise((resolve, reject) => {
      const child = spawn(forgeBin, ['login'], { cwd: path.join(APP_ROOT, 'cli'), env: childEnv });
      let out = '';
      let answered = false;
      const onData = (chunk) => {
        out += chunk;
        const link = out.match(/https?:\/\/\S+user_code=\S+/)?.[0];
        if (link && out.includes('Waiting for') && !answered) {
          answered = true;
          answer(page, link, button).catch((error) => {
            child.kill();
            reject(error);
          });
        }
      };
      child.stdout.on('data', onData);
      child.stderr.on('data', onData);
      child.on('close', (code) => resolve({ code, out }));
    });

  try {
    await step('forge doctor finds every setting', async () => {
      const { code, out } = await forge('doctor');
      assert.equal(code, 0, out);
    });

    await step('forge login, denied in the browser, saves no token', async () => {
      const { code, out } = await login('Deny');
      assert.equal(code, 1, out);
      assert.match(out, /denied in the browser/);
      assert.ok(!fs.existsSync(tokenFile));
      return { note: 'The CLI said that the sign-in was denied.' };
    });

    await step('forge login, approved in the browser', async () => {
      const { code, out } = await login('Authorize');
      assert.equal(code, 0, out);
      assert.ok(out.includes(`Signed in as ${email}`), out);
      assert.equal(fs.statSync(tokenFile).mode & 0o777, 0o600);
      for (const secret of [session().access_token, session().refresh_token]) {
        assert.ok(!out.includes(secret), 'The output contains a token');
      }
      return { note: `Signed in as ${email}. The token file has mode 0600, and the output has no token.` };
    });

    await step('forge deploy staging: each service gets its own audience and scope', async () => {
      const { code, out } = await forge('deploy', 'staging');
      assert.equal(code, 0, out);
      const claims = [...out.matchAll(/Claims: (\{.*\})/g)].map((m) => JSON.parse(m[1]));
      assert.equal(claims.length, 4);
      assert.equal(new Set(claims.map((c) => c.sub)).size, 1, 'sub must stay the developer');
      assert.deepEqual(claims.slice(1).map((c) => c.scope), ['builds:run', 'artifacts:publish', 'deployments:write']);
      const audiences = claims.slice(1).map((c) => [c.aud].flat().join());
      assert.equal(new Set(audiences).size, 3);
      assert.match(out, /"release_id": "rel_/);
      return { note: audiences.join(', ') };
    });

    await step('forge deploy production is refused without the permission', async () => {
      const { code, out } = await forge('deploy', 'production');
      assert.equal(code, 1, out);
      assert.match(out, /REFUSED \(403\)/);
      assert.match(out, /Required permission: deploy\.production/);
      return { status: 403, note: 'The refusal names deploy.production.' };
    });

    await step('With the role deploy-production, the same command deploys', async () => {
      const developer = (await list(`/admin/users?search=${encodeURIComponent(email)}`)).find((u) => u.email === email);
      const role = (await list('/admin/roles')).find((r) => r.slug === 'deploy-production');
      await call('POST', `/admin/users/${developer.id}/roles`, { roleSlug: 'deploy-production' });
      try {
        const { code, out } = await forge('deploy', 'production');
        assert.equal(code, 0, out);
      } finally {
        await call('DELETE', `/admin/users/${developer.id}/roles/${role.id}`);
      }
      const after = await forge('deploy', 'production');
      assert.equal(after.code, 1, 'The role is gone, so the command must be refused again');
      return { note: 'Allowed with the role, and refused again without it.' };
    });

    const gatewayClient = [env('GATEWAY_CLIENT_ID'), env('GATEWAY_CLIENT_SECRET')];
    const cleanupClient = [env('CLEANUP_CLIENT_ID'), env('CLEANUP_CLIENT_SECRET')];
    const exchange = (client, subject, resource, scope) =>
      form('/oauth/token', client, {
        grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
        subject_token: subject,
        subject_token_type: 'urn:ietf:params:oauth:token-type:access_token',
        resource,
        scope,
      });
    const job = { environment: 'staging', service: 'checkout-api', ref: 'main' };

    await step('The gateway refuses tokens that are not meant for it', async () => {
      const forBuild = await exchange(gatewayClient, session().access_token, buildResource, 'builds:run');
      assert.equal(forBuild.status, 200);
      const forCleanup = await form('/oauth/token', cleanupClient, {
        grant_type: 'client_credentials', scope: 'builds:prune', resource: buildResource,
      });
      assert.equal(forCleanup.status, 200);
      assert.equal((await post('/v1/deploy', null, job)).status, 401, 'no token');
      assert.equal((await post('/v1/deploy', 'not-a-token', job)).status, 401, 'no JWT');
      assert.equal((await post('/v1/deploy', forBuild.body.access_token, job)).status, 401, 'token for build-service');
      assert.equal((await post('/v1/deploy', forCleanup.body.access_token, job)).status, 401, 'token of the nightly job');
      assert.equal((await post('/v1/cleanup', session().access_token, { older_than: '14d' })).status, 401, 'developer at /v1/cleanup');
      assert.equal((await post('/v1/cleanup', forBuild.body.access_token, { older_than: '14d' })).status, 403, 'exchanged token at /v1/cleanup');
      assert.equal((await post('/v1/deploy', session().access_token, { ...job, service: '../x' })).status, 400, 'bad service name');

      // A service that receives a token cannot turn it into a token for another service.
      const again = await exchange(gatewayClient, forBuild.body.access_token, artifactResource, 'artifacts:publish');
      assert.equal(again.status, 400);
      assert.equal(again.body.error, 'invalid_grant');
      // A scope that the sign-in did not grant cannot appear in an exchange.
      const wider = await exchange(gatewayClient, session().access_token, buildResource, 'builds:prune');
      assert.equal(wider.status, 400);
      return { note: 'Five tokens refused with 401 or 403, and two exchanges refused with 400.' };
    });

    await step('forge deploy --refresh rotates the refresh token', async () => {
      const before = session();
      const { code, out } = await forge('deploy', 'staging', '--refresh');
      assert.equal(code, 0, out);
      assert.notEqual(session().refresh_token, before.refresh_token);
      return { note: 'The CLI saved a new access token and a new refresh token.' };
    });

    await step('forge cleanup prunes builds and may ask for nothing else', async () => {
      const { code, out } = await forge('cleanup');
      assert.equal(code, 0, out);
      assert.match(out, /Pruned 12 images/);
      assert.match(out, /Refused with error=invalid_scope/);
      return { note: 'builds:prune worked, and deployments:write answered invalid_scope.' };
    });

    await step('npm run ci:check finds no difference', async () => {
      const { code, out } = await run('npm', ['run', '-s', 'ci:check'], APP_ROOT);
      assert.equal(code, 0, out);
      assert.match(out, /0 change\(s\) needed/);
      return { note: '0 change(s) needed.' };
    });

    await step('forge logout ends the tokens at once', async () => {
      const old = session();
      const { code, out } = await forge('logout');
      assert.equal(code, 0, out);
      assert.ok(!fs.existsSync(tokenFile));
      assert.equal((await post('/v1/deploy', old.access_token, job)).status, 401);
      const refresh = await post('/v1/login/refresh', null, { refresh_token: old.refresh_token });
      assert.equal(refresh.status, 400);
      assert.equal(refresh.body.error, 'invalid_grant');
      return { note: 'The old access token answers 401, and the old refresh token answers invalid_grant.' };
    });
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
