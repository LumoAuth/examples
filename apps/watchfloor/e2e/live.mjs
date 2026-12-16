// The walkthrough of the Watchfloor page, in a browser and against your organization.
// The receiver must run, and the five pages of the portal must be filled in.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { APP_ROOT, readConfig } from '../receiver/src/config.mjs';
import { call, list } from '../seed/admin.mjs';

const config = readConfig();
const base = config.localUrl;

export async function signIn(page, email, password) {
  await page.goto(`${base}/`);
  await page.getByRole('link', { name: /^Sign in/ }).click();
  const cookies = page.getByRole('button', { name: 'Necessary only' });
  if (await cookies.count()) await cookies.first().click().catch(() => {});
  await page.locator('input[name=email]').first().fill(email);
  await page.getByRole('button', { name: 'Continue', exact: true }).first().click();
  const passwordField = page.locator('input[name=_password]');
  const usePassword = page.getByRole('button', { name: 'Use password' });
  await passwordField.or(usePassword).first().waitFor();
  if (!(await passwordField.isVisible())) await usePassword.click();
  await passwordField.fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).first().click();
  // LumoAuth asks for consent at the first sign-in to an application.
  const allow = page.getByRole('button', { name: /^(Allow|Authorize|Accept|Continue)/ });
  await Promise.race([
    page.waitForURL((url) => url.origin === new URL(base).origin),
    allow.first().waitFor().then(() => allow.first().click()),
  ]);
  await page.waitForURL((url) => url.origin === new URL(base).origin);
}

export async function runLiveWalkthrough(step, { attack }) {
  const missing = [
    ...config.missing,
    ...['LUMOAUTH_API_KEY', 'ANALYST_PASSWORD', ...config.optional.map((o) => o.name)].filter((name) => !process.env[name]),
  ];
  if (missing.length > 0) throw new Error(`.env has no value for ${missing.join(', ')}.`);

  const { chromium } = await import('playwright');
  const browser = await chromium.launch();
  const page = await (await browser.newContext()).newPage();
  page.setDefaultTimeout(20_000);
  const rows = (id) => page.locator(`#${id} li`);
  const appears = (id, text, timeout = 45_000) => rows(id).filter({ hasText: text }).first().waitFor({ timeout });
  const post = (route, headers = {}, body = '{}') => fetch(base + route, { method: 'POST', headers, body });

  try {
    await step('The receiver refuses what it cannot verify', async () => {
      const sign = (secret, time) => {
        const id = randomUUID();
        const v1 = createHmac('sha256', secret).update(`${time}.${id}.{}`).digest('hex');
        return { 'X-LumoAuth-Signature': `kid=v1,t=${time},id=${id},v1=${v1}` };
      };
      const now = Math.floor(Date.now() / 1000);
      const proxied = { 'X-Forwarded-For': '203.0.113.9' };
      assert.equal((await post('/webhooks/lumoauth', proxied)).status, 401, 'unsigned webhook');
      assert.equal((await post('/webhooks/lumoauth', sign('wrong', now))).status, 401, 'wrong signature');
      assert.equal((await post('/webhooks/lumoauth', sign(config.webhookSecret, now - 600))).status, 401, 'old signature');
      assert.equal((await post('/ssf/receive', { Authorization: 'Bearer wrong' })).status, 401, 'wrong bearer');
      assert.equal((await post('/ssf/receive', { Authorization: `Bearer ${config.ssfBearer}` }, 'a.b.c')).status, 400, 'not a token');
      assert.equal((await post('/siem/ocsf', { 'Content-Type': 'application/json' })).status, 401, 'no bearer');
      assert.equal((await fetch(`${base}/api/events`)).status, 401, 'no sign-in');
      assert.equal((await post('/api/agent/suspend', { Origin: 'https://other.example.com' })).status, 403, 'other origin');
      assert.equal((await post('/api/agent/suspend', { Origin: base })).status, 401, 'kill switch without a sign-in');
    });

    await step('An account without the role cannot use the console', async () => {
      const email = `visitor-${Date.now()}@${config.analystEmail.split('@')[1]}`;
      const password = `Visit-${randomUUID()}`;
      const answer = await call('POST', '/admin/users', { email, name: 'Visitor', password, emailVerified: true });
      const other = await (await browser.newContext()).newPage();
      try {
        await signIn(other, email, password);
        await other.getByRole('heading', { name: 'Your account cannot use Watchfloor' }).waitFor();
        assert.equal((await other.request.get(`${base}/api/events`)).status(), 403);
      } finally {
        await other.context().close();
        await call('DELETE', `/admin/users/${(answer.data ?? answer).id}`);
      }
    });

    await step('The analyst signs in', async () => {
      await signIn(page, config.analystEmail, process.env.ANALYST_PASSWORD);
      await page.getByRole('heading', { name: 'Incidents and webhooks' }).waitFor();
      assert.equal(await page.locator('#who').textContent(), config.analystEmail);
    });

    await step('A signed test webhook arrives', async () => {
      const hook = (await list('/admin/webhooks')).find((w) => w.url === `${config.publicUrl}/webhooks/lumoauth`);
      await call('POST', `/admin/webhooks/${hook.id}/test`);
      await appears('webhooks', 'webhook.test');
    });

    await step('The kill switch suspends the agent, and LumoAuth sends a signal', async () => {
      const before = await rows('signals-out').filter({ hasText: `agent_${config.agentId}` }).count();
      await page.getByRole('button', { name: 'Suspend agent' }).click();
      await page.getByText('The agent is suspended now.').waitFor();
      await rows('signals-out').filter({ hasText: `agent_${config.agentId}` }).nth(before).waitFor({ timeout: 60_000 });
      await appears('webhooks', 'agent.updated');
      await page.getByRole('button', { name: 'Reactivate agent' }).click();
      await page.getByText('The agent is active now.').waitFor();
    });

    await step('The audit stream and the audit log show the change', async () => {
      await page.getByRole('button', { name: 'Read the newest entries' }).click();
      await appears('audit', 'agent.');
      await appears('siem', 'agent.', 90_000);
    });

    await step('A signal about the analyst ends her session', async () => {
      const [answer] = await Promise.all([
        page.waitForResponse((response) => response.url() === `${base}/api/signal`),
        page.getByRole('button', { name: 'Send signal' }).click(),
      ]);
      if (answer.status() !== 202) throw new Error(`LumoAuth refused the signal: ${(await answer.json()).message}`);
      await page.getByRole('heading', { name: 'Your session has ended' }).waitFor({ timeout: 60_000 });
      assert.equal((await page.request.get(`${base}/api/events`)).status(), 401);
      // Her session at LumoAuth ended too: the sign-in asks for the account again.
      await page.getByRole('link', { name: 'Sign in again' }).click();
      await page.locator('input[name=email]').first().waitFor();
      await signIn(page, config.analystEmail, process.env.ANALYST_PASSWORD);
      await appears('signals-out', config.analystEmail);
    });

    if (attack) {
      await step('The attack drill opens an incident', async () => {
        const run = spawnSync(process.execPath, ['scripts/attack-sandbox.mjs', '--org', config.orgId], { cwd: APP_ROOT, encoding: 'utf8' });
        assert.equal(run.status, 0, run.stdout + run.stderr);
        console.log(run.stdout.trim().replace(/^/gm, '      '));
        assert.doesNotMatch(run.stdout, / 429 /, 'LumoAuth refuses sign-ins from this address for now. Wait 30 minutes after the last drill.');
        await appears('webhooks', 'threat.incident.opened', 240_000);
      });
    }
  } finally {
    await browser.close();
  }
}
