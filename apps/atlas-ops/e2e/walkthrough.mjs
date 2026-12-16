#!/usr/bin/env node
// Runs the walkthrough of the README in a browser.
//
//   npm run test:check
//       Checks the files only. Needs no organization.
//
//   ONCALL_ENGINEER_PASSWORD='…' npm run test:e2e
//       Needs the seed, the portal steps, `npm run dev`, and TRIAGE_WORKLOAD_PROVIDER=k8s.
//       The seed prints the password of the engineer on call when it creates the account.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadDotEnv, url } from '../seed/admin.mjs';

loadDotEnv();

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const consoleUrl = 'http://localhost:5173';
const remediationUrl = 'http://localhost:8080';
const deployAgentUrl = 'http://localhost:8081';
const email = process.env.ONCALL_ENGINEER_EMAIL;
const password = process.env.ONCALL_ENGINEER_PASSWORD;
const triageCommand = process.env.TRIAGE_COMMAND || 'npm run --silent triage';

const pass = (message) => console.log(`PASS  ${message}`);

checkFiles();
if (process.argv.includes('--check')) process.exit(0);

for (const name of ['LUMOAUTH_ORG_ID', 'TRIAGE_AGENT_ID', 'DEPLOY_AGENT_ID', 'CONSOLE_CLIENT_ID', 'ONCALL_ENGINEER_EMAIL', 'ONCALL_ENGINEER_PASSWORD']) {
  assert.ok(process.env[name], `${name} is not set`);
}
await refusals();

const { chromium } = await import('playwright');
const browser = await chromium.launch();
const context = await browser.newContext();
const page = await context.newPage();
// A model can take minutes for its first answer.
page.setDefaultTimeout(Number(process.env.E2E_TIMEOUT_MS || 30_000));
let failed = true;
try {
  await signIn();
  await approvedRollback();
  await refusedRollback();
  await suspendDeployAgent();
  await suspendFleet();
  failed = false;
} catch (error) {
  await page.screenshot({ path: path.join(root, 'e2e-failure.log.png'), fullPage: true });
  throw error;
} finally {
  if (failed) console.error(`FAIL  at ${page.url()}. See e2e-failure.log.png.`);
  await browser.close();
}
console.log('\nThe walkthrough passed.');

function checkFiles() {
  const app = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'));
  const files = ['README.md', app.envFile, app.compose, app.seed.file, app.e2e.file, ...app.parts.flatMap((part) => part.files.map((file) => file.path))];
  const missing = files.filter((file) => !fs.existsSync(path.join(root, file)));
  assert.deepEqual(missing, [], 'app.json names files that do not exist');
  pass(`${files.length} files of app.json exist`);
}

async function refusals() {
  const status = async (address, init) => (await fetch(address, init)).status;
  assert.equal(await status(`${remediationUrl}/healthz`), 200, 'start the application with `npm run dev`');
  const json = { 'Content-Type': 'application/json' };
  assert.equal(await status(`${remediationUrl}/api/deployments`), 401);
  assert.equal(await status(`${remediationUrl}/api/rollbacks`, { method: 'POST', headers: { ...json, Authorization: 'Bearer x.y.z' }, body: '{}' }), 401);
  assert.equal(await status(`${remediationUrl}/api/fleet/kill-switch`, { method: 'POST' }), 401);
  assert.ok([401, 503].includes(await status(`${remediationUrl}/ssf/events`, { method: 'POST', headers: { Authorization: 'Bearer wrong' }, body: 'x' })));
  assert.equal(await status(`${deployAgentUrl}/incidents`, { method: 'POST', headers: json, body: '{"incident_id":"INC-1","target_revision":"v2.14.2"}' }), 401);
  pass('requests without a valid token are refused');
}

async function signIn() {
  await page.goto(consoleUrl);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.locator('input[name=email]').first().fill(email);
  await page.getByRole('button', { name: 'Continue', exact: true }).first().click();
  const passwordField = page.locator('input[name=_password]');
  const usePassword = page.getByRole('button', { name: 'Use password' });
  await passwordField.or(usePassword).first().waitFor();
  if (await usePassword.isVisible()) await usePassword.click();
  await passwordField.fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).first().click();
  // The first sign-in to an application can ask for consent.
  const ready = page.getByRole('heading', { name: 'Checkout service' });
  const consent = page.getByRole('button', { name: /^(Allow|Approve|Authorize|Continue)/ });
  await ready.or(consent).first().waitFor();
  if (await consent.isVisible()) await consent.click();
  await ready.waitFor();
  pass(`${email} signed in to the Fleet Console`);
}

function badge(service, text) {
  return page.locator(`[data-service="${service}"]`).getByText(text, { exact: true }).waitFor();
}

async function triggerAlert() {
  const alert = page.getByRole('status');
  const before = (await alert.count()) ? await alert.innerText() : '';
  await page.getByRole('button', { name: 'Trigger 03:00 alert' }).click();
  await page.waitForFunction((old) => (document.querySelector('[role=status]')?.textContent ?? old) !== old, before);
  await badge('checkout-prod', 'degraded');
  return (await alert.innerText()).split(' ')[0];
}

/** Starts the triage agent. Returns its output when it ends. */
function triage() {
  const child = spawn(triageCommand, { cwd: root, shell: true });
  let output = '';
  child.stdout.on('data', (data) => (output += data));
  child.stderr.on('data', (data) => (output += data));
  return new Promise((resolve) => child.on('close', (code) => resolve({ code, output })));
}

async function answerApproval(incident, answer) {
  const approvals = await context.newPage();
  const request = approvals.locator('form, article, section, li, tr, div').filter({ hasText: incident }).filter({ has: approvals.getByRole('button', { name: answer }) }).last();
  for (let attempt = 0; attempt < 120; attempt++) {
    await approvals.goto(`${url}/account/my-agents`);
    if (await request.count()) break;
    await approvals.waitForTimeout(2000);
  }
  await request.getByRole('button', { name: answer }).first().click();
  await approvals.waitForLoadState('networkidle');
  await approvals.close();
}

async function approvedRollback() {
  const incident = await triggerAlert();
  const run = triage();
  await badge('checkout-staging', 'healthy');
  pass(`${incident}: the deploy agent rolled back staging without a person`);
  await badge('checkout-prod', 'degraded');
  await answerApproval(incident, 'Allow');
  await badge('checkout-prod', 'healthy');
  const { code, output } = await run;
  assert.equal(code, 0, output);
  assert.match(output, /"approved_by":"[0-9a-f-]{36}"/);
  pass(`${incident}: production was rolled back after the approval`);
}

async function refusedRollback() {
  const incident = await triggerAlert();
  const run = triage();
  await badge('checkout-staging', 'healthy');
  await answerApproval(incident, 'Refuse');
  const { output } = await run;
  assert.match(output, /"production":\{"ok":false,"approval":"denied"/, output);
  await badge('checkout-prod', 'degraded');
  pass(`${incident}: production stays as it is after the refusal`);
}

async function suspendDeployAgent() {
  const card = page.getByRole('article', { name: 'Atlas Deploy Agent' });
  await card.getByRole('button', { name: 'Suspend Atlas Deploy Agent' }).click();
  await card.getByRole('textbox').fill('Atlas Deploy Agent');
  await card.getByRole('button', { name: 'Suspend now' }).click();
  await card.getByText('suspended', { exact: true }).waitFor();
  await page.getByRole('region', { name: 'Security events' }).getByText(`agent_${process.env.DEPLOY_AGENT_ID}`).first().waitFor();
  pass('LumoAuth sent the session-revoked event');

  const incident = await triggerAlert();
  const { output } = await triage();
  assert.match(output, /token_revoked/, output);
  await badge('checkout-staging', 'degraded');
  pass(`${incident}: the remediation service refuses the suspended agent with token_revoked`);
}

async function suspendFleet() {
  await page.getByRole('button', { name: 'Suspend entire fleet' }).click();
  await page.getByRole('textbox').fill('atlas-ops-fleet');
  await page.getByRole('button', { name: 'Suspend now' }).click();
  await page.getByText('Fleet suspended').waitFor();
  const { code, output } = await triage();
  assert.notEqual(code, 0, output);
  pass('the triage agent receives no token while the fleet is suspended');

  for (const name of ['Atlas Triage Agent', 'Atlas Deploy Agent']) {
    const card = page.getByRole('article', { name });
    await card.getByRole('button', { name: `Resume ${name}` }).click();
    await card.getByText('active', { exact: true }).waitFor();
  }
  pass('both agents are active again');
}
