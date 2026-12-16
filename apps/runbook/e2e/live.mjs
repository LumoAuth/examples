// The live part of the walkthrough: the calls of checklist/ONBOARDING_CHECKLIST.md through
// the LumoAuth MCP server, and then the sample app in a browser. A script takes the place
// of the coding agent. It creates the same objects in your organization as the agent does,
// and a second run creates nothing.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { APP_ROOT } from '../seed/admin.mjs';
import { openMcp, signInToMcp } from './mcp-client.mjs';

const APP_URL = 'http://localhost:3000';
const DOCS = 'https://docs.lumoauth.dev';
const SECRET_KEYS = ['LUMOAUTH_CLIENT_SECRET', 'LUMOAUTH_WEBHOOK_SECRET', 'LUMOAUTH_API_KEY', 'SESSION_SECRET'];

export async function runLiveWalkthrough({ step, spec }) {
  const baseUrl = (process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
  const orgId = (process.env.LUMOAUTH_ORG_ID || '').trim();
  const mcpUrl = `${baseUrl}/mcp`;
  const account = { email: process.env.RUNBOOK_ADMIN_EMAIL, password: process.env.RUNBOOK_ADMIN_PASSWORD };
  const webhookUrl = (process.env.WEBHOOK_URL || '').trim();
  const { application, roles, webhook: hookSpec, firstAdministrator: person, mcpAccess } = spec;
  const webhook = { url: webhookUrl || 'https://acme-logistics.example.com/webhooks/lumoauth', events: hookSpec.events, isActive: hookSpec.isActive };

  const browser = await chromium.launch({ headless: Boolean(account.password) });

  /** Signs in as the developer and picks the access of each area, as on walkthrough steps 3 and 5. */
  async function connect(areas) {
    const context = await browser.newContext();
    try {
      const tokens = await signInToMcp({
        mcpUrl,
        openPage: async (url) => {
          const page = await context.newPage();
          await page.goto(url);
          await page.locator('input[name=org]').fill(orgId);
          await page.getByRole('button', { name: 'Continue', exact: true }).click();
          await signIn(page, account);
          await page.getByText('Choose what this application may do').waitFor({ timeout: 300_000 });
          const wanted = new Map(areas.map(({ scope }) => scope.split(':').slice(1)));
          for (const name of new Set(await page.locator('input[name^="access["]').evaluateAll((all) => all.map((el) => el.name)))) {
            const level = wanted.get(name.slice('access['.length, -1)) ?? 'none';
            await page.locator('label').filter({ has: page.locator(`input[name="${name}"][value="${level}"]`) }).click();
          }
          await page.getByRole('button', { name: 'Authorize', exact: true }).click();
        },
      });
      return { mcp: await openMcp({ mcpUrl, accessToken: tokens.access_token }), tokens };
    } finally {
      await context.close();
    }
  }

  /** Steps 1 to 5 of the checklist: search first, create only what is missing. */
  async function findOrCreate(mcp, listTool, args, matches, createTool, createArgs, created) {
    const found = (await mcp.call(listTool, { limit: 100, ...args })).data.find(matches);
    if (found) return found;
    created.push(createTool);
    const answer = await mcp.call(createTool, createArgs);
    return answer.data ?? answer;
  }

  async function createAppAndRoles(mcp, created) {
    const app = await findOrCreate(mcp, 'list_applications', { search: application.name }, (c) => c.name === application.name, 'create_application', application, created);
    // Store a one-time secret at once: if a later call fails, it is not lost.
    if (app.secret) writeEnv({ LUMOAUTH_CLIENT_ID: app.clientId, LUMOAUTH_CLIENT_SECRET: app.secret });
    const stored = await mcp.call('get_application', { clientId: app.clientId });
    assert.deepEqual((stored.data ?? stored).redirectUris, application.redirectUris);
    const roleIds = {};
    for (const role of roles) {
      const item = await findOrCreate(mcp, 'list_roles', {}, (r) => r.slug === role.slug, 'create_role', role, created);
      roleIds[role.slug] = item.id;
    }
    return { clientId: app.clientId, roleIds };
  }

  async function refused(call, reason) {
    const error = await call().then(() => null, (e) => e);
    assert.ok(error, `The call must be refused with ${reason}.`);
    assert.match(error.message, new RegExp(reason));
    return error;
  }

  let app;
  try {
    await step('Preflight creates nothing and passes twice', () => {
      for (let i = 0; i < 2; i++) execFileSync(process.execPath, ['seed/seed.mjs'], { cwd: APP_ROOT });
      return { note: `The MCP server and the organization "${orgId}" answer.` };
    });

    await step('Connect with Applications and Roles only, and see the refusals', async () => {
      const { mcp, tokens } = await connect(mcpAccess.minimalExperimentAreas);
      const me = await mcp.call('whoami');
      assert.equal(me.organization.address, orgId);
      assert.deepEqual(me.access, { clients: 'write', roles: 'write', webhooks: 'read' });

      const tools = (await mcp.listTools()).map((tool) => tool.name);
      assert.ok(tools.includes('list_webhooks') && !tools.includes('create_webhook') && !tools.includes('create_user'));
      const created = [];
      await createAppAndRoles(mcp, created);
      const error = await refused(() => mcp.call('create_webhook', webhook), 'manage:webhooks:write');
      assert.equal(error.code, 403);
      await mcp.close();

      const admin = await fetch(`${baseUrl}/orgs/${orgId}/api/v1/admin/clients`, { headers: { Authorization: `Bearer ${tokens.access_token}` } });
      assert.ok([401, 403].includes(admin.status), `The Admin API must refuse the MCP token (got ${admin.status}).`);
      return { note: `Created: ${created.join(', ') || 'nothing, all objects exist'}. create_webhook was not listed, and a direct call answered 403.` };
    }, { docsHref: `${DOCS}/mcp-server/access#refused-calls` });

    await step('Connect again with all areas of the checklist and finish it', async () => {
      const { mcp } = await connect(mcpAccess.areas);
      const created = [];
      const { clientId, roleIds } = await createAppAndRoles(mcp, created);
      if (webhookUrl) {
        const hook = await findOrCreate(mcp, 'list_webhooks', {}, (w) => w.url === webhookUrl, 'create_webhook', webhook, created);
        if (hook.secret) writeEnv({ LUMOAUTH_WEBHOOK_SECRET: hook.secret });
      }
      const user = await findOrCreate(mcp, 'list_users', { search: person.email }, (u) => u.email === person.email, 'create_user',
        { email: person.email, name: person.name, givenName: person.givenName, familyName: person.familyName }, created);
      const held = (await mcp.call('list_user_roles', { userId: user.id })).data;
      if (!held.some((r) => r.slug === person.roleSlug)) {
        created.push('add_user_role');
        await mcp.call('add_user_role', { userId: user.id, roleId: roleIds[person.roleSlug] });
      }
      if (created.includes('create_user')) await mcp.call('send_password_reset', { userId: user.id });

      await mcp.call('get_settings');
      await mcp.call('get_mfa_policy');
      const tools = (await mcp.listTools()).map((tool) => tool.name);
      const forbidden = tools.filter((name) => /^(create|update|delete|set)_.*(setting|mfa|social|template|password)/.test(name));
      assert.deepEqual(forbidden, []);
      await refused(() => mcp.call('update_settings', { name: 'Changed' }), '(?:[Uu]nknown|not found|no tool)');

      const again = [];
      await createAppAndRoles(mcp, again);
      assert.deepEqual(again, [], 'A second pass must create nothing.');

      const log = (await mcp.call('list_audit_logs', { eventType: 'mcp.management.tool_call', limit: 100 })).data;
      assert.ok(log.some((e) => e.status === 'success') && log.some((e) => e.status === 'failure'));
      await mcp.close();

      const env = readEnv();
      assert.equal(env.LUMOAUTH_CLIENT_ID, clientId, '.env must name the application of the checklist. Its secret is shown only once: rotate it in the portal.');
      return { note: `Created: ${created.join(', ') || 'nothing, all objects exist'}. The one-time secrets are in .env.` };
    }, { docsHref: `${DOCS}/mcp-server/tools` });

    await step('npm run verify passes', () => {
      const output = execFileSync(process.execPath, ['sample-app/verify-env.mjs'], { cwd: APP_ROOT, env: { ...process.env, ...readEnv() }, encoding: 'utf8' });
      noSecrets(output);
      return { note: readEnv().LUMOAUTH_API_KEY ? 'It also found the application, roles, webhook and administrator.' : 'Without LUMOAUTH_API_KEY it checked only .env and the discovery documents.' };
    });

    await step('Sample app: setup check, live verification, webhooks and audit log', async () => {
      await fetch(APP_URL).then(() => { throw new Error('Port 3000 is in use. Stop the running app first.'); }, () => {});
      app = spawn(process.execPath, ['sample-app/server.mjs'], { cwd: APP_ROOT, env: { ...process.env, ...readEnv() }, stdio: 'ignore' });
      await until(() => fetch(`${APP_URL}/api/health`).then((r) => r.ok));
      const context = await browser.newContext();
      const page = await context.newPage();
      await page.goto(APP_URL);
      await page.getByText('All required .env settings present').waitFor();
      noSecrets(await page.content());

      await page.getByRole('button', { name: 'Run live verification' }).click();
      await page.locator('#live-check-results table').waitFor();
      assert.equal(await page.locator('#live-check-results .badge-miss').count(), 0, await page.locator('#live-check-results').innerText());

      const testButton = page.getByRole('button', { name: 'Send local signed test' });
      if (webhookUrl) {
        await testButton.click();
        await page.getByText('verified (200)').first().waitFor();
      } else {
        assert.ok(await testButton.isDisabled());
      }
      const published = await fetch(APP_URL, { headers: { 'X-Forwarded-For': '203.0.113.7' } });
      assert.equal(published.status, 404, 'Through a tunnel, only the webhook receiver may answer.');

      if (readEnv().LUMOAUTH_API_KEY) {
        await page.locator('#audit-status').selectOption('failure');
        await page.locator('#audit-body').getByText('create_webhook').first().waitFor();
      }
      const foreign = await fetch(`${APP_URL}/api/webhooks/test-local`, { method: 'POST', headers: { Origin: 'https://other.example' } });
      assert.equal(foreign.status, 403);
      await context.close();
      return { note: 'The page shows no secret, and another website cannot send the test.' };
    }, { docsHref: `${DOCS}/user-guide/integrations/webhooks` });

    if (webhookUrl) {
      await step('Send test event in the portal reaches the sample app with a valid signature', async () => {
        const context = await browser.newContext();
        const page = await context.newPage();
        await page.goto(`${baseUrl}/orgs/${orgId}/login`);
        await signIn(page, account);
        await page.waitForURL((url) => !url.pathname.endsWith('/login'), { timeout: 300_000 });
        await page.goto(`${baseUrl}/orgs/${orgId}/portal/integrations?section=webhooks`);
        await page.getByRole('button', { name: `Actions for webhook ${webhookUrl}` }).click();
        await page.getByRole('button', { name: 'Send test event' }).click();
        await until(() => fetch(`${APP_URL}/api/webhooks`).then((r) => r.json()).then((d) => d.deliveries.some((x) => x.event === 'webhook.test')));
        await context.close();
        const unsigned = await fetch(webhookUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        assert.equal(unsigned.status, 401);
        const audit = await fetch(new URL('/audit', webhookUrl));
        assert.equal(audit.status, 404);
        return { note: 'The public address refuses an unsigned request with 401, and GET /audit with 404.' };
      }, { docsHref: `${DOCS}/user-guide/integrations/webhooks` });
    }

    await step('Sample app: sign in through the new application, and sign out', async () => {
      const context = await browser.newContext();
      const page = await context.newPage();
      await page.goto(APP_URL);
      await page.getByRole('link', { name: 'Sign in with LumoAuth' }).click();
      await signIn(page, account);
      const authorize = page.getByRole('button', { name: 'Authorize', exact: true });
      const signOut = page.getByRole('link', { name: 'Sign out' });
      await authorize.or(signOut).first().waitFor({ timeout: 300_000 });
      if (await authorize.isVisible()) await authorize.click();
      await signOut.waitFor();
      await page.getByRole('button', { name: 'Show the token' }).first().click();
      assert.match(await page.locator('#htw-list pre').first().innerText(), new RegExp(readEnv().LUMOAUTH_CLIENT_ID));
      assert.equal((await context.request.get(`${APP_URL}/api/me`)).status(), 200);
      await signOut.click();
      await page.getByRole('link', { name: 'Sign in with LumoAuth' }).waitFor();
      assert.equal((await context.request.get(`${APP_URL}/api/me`)).status(), 401);
      await context.close();
      return { note: 'GET /api/me answered 200 during the session and 401 after the sign-out.' };
    });
  } finally {
    app?.kill();
    await browser.close();
  }
}

/** Fills the hosted sign-in pages. Without a password in the settings, the developer does it. */
async function signIn(page, { email, password }) {
  if (!password) {
    console.log('Sign in in the browser window that is open.');
    return;
  }
  await page.locator('input[name=email]').first().waitFor();
  const cookieBanner = page.getByRole('button', { name: 'Necessary only' });
  if (await cookieBanner.isVisible()) await cookieBanner.click();
  await page.locator('input[name=email]').first().fill(email);
  await page.getByRole('button', { name: 'Continue', exact: true }).first().click();
  const passwordField = page.locator('input[name=_password]');
  const usePassword = page.getByRole('button', { name: 'Use password' });
  await passwordField.or(usePassword).filter({ visible: true }).first().waitFor();
  if (!(await passwordField.isVisible())) await usePassword.click();
  await passwordField.fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).first().click();
}

function readEnv() {
  const lines = fs.readFileSync(path.join(APP_ROOT, '.env'), 'utf8').split(/\r?\n/);
  return Object.fromEntries(lines.filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
}

/** Writes values into .env and keeps every other line. Never prints them. */
function writeEnv(values) {
  const file = path.join(APP_ROOT, '.env');
  let text = fs.readFileSync(file, 'utf8');
  for (const [name, value] of Object.entries(values)) {
    const line = new RegExp(`^${name}=.*$`, 'm');
    text = line.test(text) ? text.replace(line, () => `${name}=${value}`) : `${text}\n${name}=${value}\n`;
  }
  fs.writeFileSync(file, text, { mode: 0o600 });
}

function noSecrets(text) {
  const env = readEnv();
  for (const key of SECRET_KEYS) assert.ok(!env[key] || !text.includes(env[key]), `${key} must not appear in the output.`);
}

async function until(check) {
  for (let i = 0; i < 50; i++) {
    if (await check().catch(() => false)) return;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error('The sample app did not answer as expected.');
}
