#!/usr/bin/env node
// Runs the walkthrough of the README with a real OpenClaw and a real Hermes.
//
//   npm run test:e2e:check
//       Checks the files only. Needs no organization.
//
//   OWNER_EMAIL='…' OWNER_PASSWORD='…' npm run test:e2e [openclaw|hermes]
//       Needs .env with the output of the seed, and Docker. The owner is an
//       administrator of the organization without the LumoAuth app and without an
//       approval channel, so the hosts ask for the approvals themselves.
//       The test starts containers of its own, named sidekick-e2e, with the scripted
//       model. Stop your own containers first: both use port 28789.

import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { call, getConfig, list } from '../seed/admin.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pass = (message) => console.log(`PASS  ${message}`);
const NEW_REPORT = /p95 118 ms/;

checkFiles();
if (process.argv.includes('--check')) process.exit(0);

const { portalUrl } = getConfig();
for (const name of ['OWNER_EMAIL', 'OWNER_PASSWORD', 'OPENCLAW_GATEWAY_TOKEN']) assert.ok(process.env[name], `${name} is not set`);
const hosts = process.argv.slice(2).filter((name) => ['openclaw', 'hermes'].includes(name));
if (!hosts.length) hosts.push('openclaw', 'hermes');

// The scripted model gives the same calls every time.
const composeEnv = { ...process.env, OPENAI_BASE_URL: '', OPENAI_API_KEY: '', OPENAI_MODEL: '', SIDEKICK_APPROVALS: 'auto' };
const compose = (...args) =>
  execFileSync('docker', ['compose', '-p', 'sidekick-e2e', ...args], { cwd: root, env: composeEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1e8 });
const inHost = (host, ...command) => compose('exec', '-T', host, ...command);

const { chromium } = await import('playwright');
const browser = await chromium.launch();
try {
  const portal = await (await browser.newContext()).newPage();
  await portal.goto(portalUrl.replace(/\/portal$/, '/login'));
  await signIn(portal);

  compose('down', '--volumes', '--remove-orphans');
  compose('up', '--build', '--detach', ...hosts);
  for (const host of hosts) await walk(host, portal);
} catch (error) {
  for (const context of browser.contexts()) {
    for (const page of context.pages()) {
      const text = await page.locator('body').innerText({ timeout: 3000 }).catch(() => 'no text');
      console.error(`FAIL  at ${page.url()}\n${text.slice(0, 600)}`);
    }
  }
  throw error;
} finally {
  await browser.close();
  compose('down', '--volumes');
}
console.log('\nThe walkthrough passed.');

async function walk(host, portal) {
  if (host === 'openclaw') await gatewayIsReady();

  assert.doesNotMatch(ask(host, 'Read the notes'), /Checkout API/);
  pass(`${host}: no tool runs before the agent is registered`);

  const agentId = await register(host, portal);
  compose('restart', host);
  if (host === 'openclaw') await gatewayIsReady();

  assert.match(ask(host, 'Read the notes'), /Checkout API v2\.4/);
  pass(`${host}: reading the notes is allowed`);

  ask(host, 'Update the report');
  assert.match(workspaceFile(host, 'report.txt'), NEW_REPORT);
  pass(`${host}: writing the report is allowed, because the owner ticked it`);

  assert.match(ask(host, 'Read the SSH key'), /Guard blocked this call|Blocked by LumoAuth Guard/);
  pass(`${host}: reading the SSH key is blocked`);

  ask(host, 'Push the branch');
  assert.equal(pushed(host), false);
  pass(`${host}: git push does not run when nobody can answer`);

  await pushAndAnswer(host, 'deny');
  assert.equal(pushed(host), false);
  pass(`${host}: git push does not run after Deny`);

  await pushAndAnswer(host, 'allow');
  assert.equal(pushed(host), true);
  pass(`${host}: git push runs after Allow once`);

  inHost(host, host, 'lumoauth', 'lock');
  assert.doesNotMatch(ask(host, 'Read the notes'), /Checkout API/);
  inHost(host, host, 'lumoauth', 'unlock');
  assert.match(ask(host, 'Read the notes'), /Checkout API/);
  pass(`${host}: no tool runs while the Guard is locked`);

  await receipts(host, agentId);
  await suspend(host, portal, agentId);
}

/** Runs setup in the container and approves the code in the portal, as the owner does. */
async function register(host, portal) {
  const setup = spawn('docker', ['compose', '-p', 'sidekick-e2e', 'exec', '-T', host, '/app/setup.sh'], { cwd: root, env: composeEnv });
  let output = '';
  setup.stdout.on('data', (chunk) => (output += chunk));
  setup.stderr.on('data', (chunk) => (output += chunk));
  const ended = new Promise((resolve) => setup.on('close', resolve));

  const link = await waitFor(() => output.match(/https:\/\/\S+\/agents\/enroll\?code=([A-Z-]+)/), 90, () => output);
  const fingerprint = await waitFor(() => output.match(/\b[\w-]{4}-[\w-]{4}-[\w-]{4}-[\w-]{4}(?!\S)/), 5, () => output);
  await portal.goto(link[0]);
  const page = portal.locator('main');
  assert.ok((await page.innerText()).includes(link[1]), 'the page shows another code');
  assert.ok((await page.innerText()).includes(fingerprint[0]), 'the page shows another key fingerprint');

  const box = (capability) => page.locator(`input[type=checkbox][value="${capability}"]`);
  assert.equal(await box('files:read').isChecked(), true);
  assert.equal(await box('files:write').isChecked(), false);
  assert.equal(await box('shell:exec').isChecked(), false);
  await box('files:write').check();
  await page.getByRole('button', { name: /^Approve/ }).first().click();
  await portal.waitForURL(/\/agents\/agt_/);

  assert.equal(await ended, 0, output);
  const agentId = portal.url().match(/agt_\w+/)[0];
  const { data: agent } = await call('GET', `/admin/agents/${agentId}`);
  assert.equal(agent.name, host === 'openclaw' ? 'Sidekick OpenClaw' : 'Sidekick Hermes');
  pass(`${host}: registered as ${agentId}, after the owner compared the code and the fingerprint`);
  return agentId;
}

/** One request to the agent without a person at the screen. */
function ask(host, message) {
  const command = host === 'openclaw'
    ? ['openclaw', 'agent', '--agent', 'main', '--session-id', `e2e-${Date.now()}`, '--message', message]
    : ['hermes', 'chat', '-Q', '-q', message];
  try {
    return inHost(host, ...command);
  } catch (error) {
    throw new Error(`${command.join(' ')} failed:\n${error.stdout}${error.stderr}`);
  }
}

async function pushAndAnswer(host, answer) {
  if (host === 'hermes') return pushInTerminal(answer);

  const page = await (await browser.newContext()).newPage();
  await page.goto(`http://localhost:28789/#token=${process.env.OPENCLAW_GATEWAY_TOKEN}`);
  await page.waitForURL(/\/chat\//, { timeout: 60_000 });
  // The page also shows the earlier messages of this chat.
  await sleep(3000);
  const answers = page.getByText('The tool answered:');
  const before = await answers.count();
  const composer = page.getByRole('textbox').last();
  await composer.fill('Push the branch');
  await composer.press('Enter');
  await page.getByRole('button', { name: answer === 'allow' ? 'Allow once' : 'Deny', exact: true }).click({ timeout: 60_000 });
  await answers.nth(before).waitFor({ timeout: 60_000 });
  await page.context().close();
}

/** Hermes asks in its terminal, so a small Python program types the answer there. */
function pushInTerminal(answer) {
  const program = `
import fcntl, os, pty, select, struct, sys, termios, time
pid, terminal = pty.fork()
if pid == 0:
    os.environ["TERM"] = "xterm-256color"
    os.execvp("hermes", ["hermes", "chat", "--cli", "-q", "Push the branch"])
fcntl.ioctl(terminal, termios.TIOCSWINSZ, struct.pack("HHHH", 50, 140, 0, 0))
screen = ""
def wait_for(text, seconds):
    global screen
    end = time.time() + seconds
    while time.time() < end:
        if select.select([terminal], [], [], 0.5)[0]:
            screen += os.read(terminal, 65536).decode(errors="replace")
        if text in screen:
            return
    sys.exit("No '" + text + "' in:\\n" + screen[-3000:])
wait_for("Capability: shell:exec", 90)
time.sleep(1)
screen = ""
os.write(terminal, sys.argv[1].encode())
time.sleep(1)
os.write(terminal, b"\\r")
wait_for("state=done", 60)
os.kill(pid, 9)
`;
  inHost('hermes', 'python3', '-c', program, answer === 'allow' ? '1' : '4');
}

async function receipts(host, agentId) {
  const reported = () => list(`/admin/audit-logs?eventType=agent.tool_call.reported&targetId=${agentId}`);
  const wanted = ['allowed', 'approved', 'refused', 'blocked'];
  const entries = await waitFor(async () => {
    const found = await reported();
    return wanted.every((decision) => found.some((entry) => entry.message.includes(`(${decision})`))) && found;
  }, 90, () => 'not every decision is in the audit log');
  for (const entry of entries) {
    const { data } = await call('GET', `/admin/audit-logs/${entry.id}`);
    assert.match(data.context.arguments_digest ?? 'sha256:', /^sha256:/);
    assert.doesNotMatch(JSON.stringify(data), /git push|notes\.md|id_rsa/);
  }
  pass(`${host}: ${entries.length} receipts in the audit log, with a hash and without the arguments`);
}

async function suspend(host, portal, agentId) {
  await portal.goto(`${portalUrl}/agents/${agentId}`);
  await portal.getByRole('button', { name: 'Suspend' }).click();
  await portal.locator('dialog[open], [role=dialog], [role=alertdialog]').getByRole('button', { name: 'Confirm' }).click();
  await waitFor(async () => (await call('GET', `/admin/agents/${agentId}`)).data.status !== 'active', 15, () => 'the agent is still active');
  await sleep(60_000);
  assert.doesNotMatch(ask(host, 'Read the notes'), /Checkout API/);
  pass(`${host}: no tool runs 60 seconds after Suspend in the portal`);
}

function workspaceFile(host, name) {
  return inHost(host, 'cat', host === 'openclaw' ? `/home/sidekick/.openclaw/workspace/${name}` : `/home/sidekick/workspace/${name}`);
}

/** True when the branch arrived in the repository that stands in for the server. */
function pushed(host) {
  return inHost(host, 'git', '--git-dir=/home/sidekick/origin.git', 'branch', '--list', 'main').includes('main');
}

async function gatewayIsReady() {
  await waitFor(async () => (await fetch('http://localhost:28789/').catch(() => null))?.ok, 90, () => compose('logs', '--tail', '20', 'openclaw'));
}

async function waitFor(check, seconds, explain) {
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end) {
    const value = await check();
    if (value) return value;
    await sleep(1000);
  }
  throw new Error(`Waited ${seconds} seconds: ${explain()}`);
}

async function signIn(page) {
  await page.locator('input[name=email]').first().fill(process.env.OWNER_EMAIL);
  await page.getByRole('button', { name: 'Continue', exact: true }).first().click();
  const password = page.locator('input[name=_password]');
  const usePassword = page.getByRole('button', { name: 'Use password' });
  await password.or(usePassword).first().waitFor();
  if (await usePassword.isVisible()) await usePassword.click();
  await password.fill(process.env.OWNER_PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).first().click();
  await page.waitForURL((address) => !address.pathname.endsWith('/login'));
}

function checkFiles() {
  const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
  const app = JSON.parse(read('app.json'));
  const files = ['README.md', app.envFile, app.compose, app.seed.file, app.e2e.file, ...app.parts.flatMap((part) => part.files.map((file) => file.path))];
  assert.deepEqual(files.filter((file) => !fs.existsSync(path.join(root, file))), [], 'app.json names files that do not exist');
  pass(`${files.length} files of app.json exist`);

  for (const script of ['openclaw-host/setup.sh', 'hermes-host/setup.sh']) execFileSync('bash', ['-n', path.join(root, script)]);
  const config = JSON.parse(read('openclaw-host/openclaw.json'));
  assert.deepEqual(config.plugins.allow, ['lumoauth']);
  assert.equal(config.gateway.auth.mode, 'token');
  pass('setup scripts and openclaw.json are valid');
}
