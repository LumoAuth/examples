#!/usr/bin/env node
// Runs the walkthrough of the README.
//
//   npm run test:e2e:check
//       Checks the files only. Needs no organization.
//
//   APPROVER_EMAIL='…' APPROVER_PASSWORD='…' DEVELOPER_PASSWORD='…' npm run test:e2e
//       Needs the seed, `npm run dev`, and `npm --prefix agent install`.
//       The approver is a portal administrator. The seed prints the password of
//       the developer when it creates the account.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { call, list, loadDotEnv, org, portalUrl } from '../seed/admin.mjs';

loadDotEnv();

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const gatewayUrl = (process.env.GATEWAY_PUBLIC_URL || 'http://localhost:8080').replace(/\/+$/, '');
const proxyUrl = process.env.VENDOR_PROXY_URL || 'http://localhost:3003/vendor/mcp';
const developerEmail = process.env.DEVELOPER_EMAIL || 'alex.rivera@northwind-labs.example.com';
const pass = (message) => console.log(`PASS  ${message}`);

checkFiles();
if (process.argv.includes('--check')) process.exit(0);

for (const name of [
  'WAREHOUSE_MCP_SERVER_ID', 'ISSUES_MCP_SERVER_ID', 'VENDOR_MCP_SERVER_ID', 'RELEASE_AGENT_CLIENT_ID', 'DEVELOPER_AGENT_CLIENT_ID',
  'DEVELOPER_MCP_CLIENT_ID', 'APPROVER_EMAIL', 'APPROVER_PASSWORD', 'DEVELOPER_PASSWORD',
]) {
  assert.ok(process.env[name], `${name} is not set`);
}

await challenges();
await registrations();
await vendorGateway();

const { chromium } = await import('playwright');
const browser = await chromium.launch();
try {
  const approver = await browser.newContext();
  const portal = await approver.newPage();
  await portal.goto(portalUrl().replace(/\/portal$/, '/login'));
  await signIn(portal, process.env.APPROVER_EMAIL, process.env.APPROVER_PASSWORD);
  await portal.waitForURL((address) => !address.pathname.endsWith('/login'));

  await refusedDeletion(portal);
  await approvedDeletion(portal);
  await approvedTableDrop(portal);
  await developerTools();
  await delegatedCall();
} catch (error) {
  for (const context of browser.contexts()) {
    for (const page of context.pages()) console.error(`FAIL  at ${page.url()}\n${(await page.locator('body').innerText()).slice(0, 600)}`);
  }
  throw error;
} finally {
  await browser.close();
}
console.log('\nThe walkthrough passed.');

function checkFiles() {
  const app = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'));
  const files = ['README.md', app.envFile, app.compose, app.seed.file, app.e2e.file, ...app.parts.flatMap((part) => part.files.map((file) => file.path))];
  const missing = files.filter((file) => !fs.existsSync(path.join(root, file)));
  assert.deepEqual(missing, [], 'app.json names files that do not exist');
  pass(`${files.length} files of app.json exist`);

  assert.doesNotMatch(fs.readFileSync(path.join(root, 'vendor-mcp/server.mjs'), 'utf8'), /@lumoauth\/|from ['"]lumoauth['"]/);
  pass('vendor-mcp/server.mjs imports no LumoAuth code');
}

function post(address, message, headers = {}) {
  return fetch(address, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers },
    body: typeof message === 'string' || Buffer.isBuffer(message) ? message : JSON.stringify({ jsonrpc: '2.0', id: 1, ...message }),
  });
}
function callTool(name, args = {}) {
  return { method: 'tools/call', params: { name, arguments: args } };
}

/** Every server answers 401 and names its metadata. Only Issues asks for DPoP. */
async function challenges() {
  for (const [name, scheme] of [['warehouse', 'Bearer'], ['issues', 'DPoP'], ['vendor', 'Bearer']]) {
    const refused = await post(`${gatewayUrl}/${name}/mcp`, { method: 'tools/list' });
    const challenge = refused.headers.get('www-authenticate') ?? '';
    assert.equal(refused.status, 401, `${name}: start the application with \`npm run dev\``);
    assert.ok(challenge.startsWith(`${scheme} `), `${name}: ${challenge}`);
    const metadata = await (await fetch(/resource_metadata="([^"]+)"/.exec(challenge)[1])).json();
    assert.equal(metadata.resource, `${gatewayUrl}/${name}/mcp`);
    assert.equal(Boolean(metadata.dpop_bound_access_tokens_required), scheme === 'DPoP');
  }
  pass('the three servers answer 401 with their metadata');
}

async function registrations() {
  for (const name of ['WAREHOUSE', 'ISSUES', 'VENDOR']) {
    const id = process.env[`${name}_MCP_SERVER_ID`];
    const server = (await call('GET', `/admin/mcp/servers/${id}`)).data;
    assert.equal(server.require_dpop, name === 'ISSUES');
  }
  const names = (await list('/admin/mcp/servers')).map((server) => server.resource_uri);
  assert.equal(new Set(names).size, names.length, 'the seed created a server twice');
  pass('three servers are registered once, and only Issues requires DPoP');
}

/** Envoy and the check service stop what the legacy server would accept. */
async function vendorGateway() {
  const require = createRequire(path.join(root, 'agent/package.json'));
  const { LumoAgent } = require('@lumoauth/agent');
  const agent = new LumoAgent({
    baseUrl: process.env.LUMOAUTH_URL,
    orgId: org,
    clientId: process.env.RELEASE_AGENT_CLIENT_ID,
    clientSecret: process.env.RELEASE_AGENT_CLIENT_SECRET,
  });
  const address = `${gatewayUrl}/vendor/mcp`;
  const { accessToken } = await agent.mcp.getTokenDetailed(address);
  const send = (message, headers) => post(address, message, { Authorization: `Bearer ${accessToken}`, ...headers });

  assert.equal((await send(callTool('get_contract', { vendor_id: 'vnd-acme' }))).status, 200);
  const denied = JSON.stringify({ jsonrpc: '2.0', id: 1, ...callTool('check_sla', { vendor_id: 'vnd-acme' }) });
  assert.equal((await send(denied)).status, 403);
  pass('the gateway runs a granted vendor tool and refuses another one');

  // `lumoauth ext-authz` refuses every body that it cannot read, so no tool call reaches the server unchecked.
  await unreadableBodies(send, denied);
  pass('the gateway refuses a body that the check service cannot read');

  const forged = { 'X-LumoAuth-Subject': 'user:forged', 'X-LumoAuth-Actor': 'forged', 'X-LumoAuth-Is-Jit': 'true' };
  const identity = await (await send(callTool('whoami'), forged)).text();
  assert.doesNotMatch(identity, /forged/);
  assert.match(identity, new RegExp(`agent_${process.env.RELEASE_AGENT_CLIENT_ID}`));
  assert.match(identity, /authorization_header_present\\": false/);
  pass('the vendor server receives verified headers and no token');

  const warehouse = await post(`${gatewayUrl}/warehouse/mcp`, { method: 'tools/list' }, { Authorization: `Bearer ${accessToken}` });
  assert.equal(warehouse.status, 401);
  pass('the Warehouse server refuses a token for the Vendor server');

  // The same rules apply in `lumoauth secure`, without Envoy. The proxy serves the
  // same registered server, so the same token works there.
  const sendToProxy = (message, headers) => post(proxyUrl, message, { Authorization: `Bearer ${accessToken}`, ...headers });
  assert.equal((await sendToProxy(callTool('get_contract', { vendor_id: 'vnd-acme' }))).status, 200);
  // The proxy answers a denied tool as a tool error; Envoy can only answer with a status.
  assert.match(await (await sendToProxy(denied)).text(), /"isError":true/);
  await unreadableBodies(sendToProxy, denied, { partial: false });
  pass('the proxy refuses a denied tool and a body that it cannot read');
}

/** Sends a denied tool call in forms that a lenient JSON reader would still run. */
async function unreadableBodies(send, denied, { partial = true } = {}) {
  const refusals = [
    ['gzip', 415, gzipSync(denied), { 'Content-Encoding': 'gzip' }],
    ['UTF-16', 415, Buffer.from(denied, 'utf16le'), { 'Content-Type': 'application/json; charset=utf-16le' }],
    ['byte order mark', 400, Buffer.from(`\ufeff${denied}`)],
    ['field named twice', 400, denied.replace('"method"', '"method":"ping","method"')],
    ['field in another case', 400, denied.replace('"method"', '"Method"')],
    ['escaped field name', 400, denied.replace('"method":"tools/call"', '"method":"ping","\\u006dethod":"tools/call"')],
    ['tools/call without id', 400, JSON.stringify({ jsonrpc: '2.0', method: 'tools/call', params: JSON.parse(denied).params })],
  ];
  // Envoy sends the check service at most 64 KiB.
  if (partial) refusals.push(['body above 64 KiB', 413, ' '.repeat(70_000) + denied]);
  for (const [name, status, body, headers] of refusals) {
    const answer = await send(body, headers);
    assert.equal(answer.status, status, `${name}: ${answer.status} ${await answer.text()}`);
  }
}

function run(file, args = [], env = {}) {
  const child = spawn(process.execPath, [file, ...args], { cwd: root, env: { ...process.env, ...env } });
  const result = { output: '' };
  process.on('exit', () => child.kill());
  child.stdout.on('data', (data) => (result.output += data));
  child.stderr.on('data', (data) => (result.output += data));
  result.done = new Promise((resolve) => child.on('close', resolve));
  return result;
}

async function releaseAgent(portal, project, answer) {
  const trace = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'toolshed-')), 'trace.json');
  const agent = run('agent/release-agent.mjs', ['--request-approval', `--project=${project}`], { TRACE_FILE: trace });
  await answerRequest(portal, project, answer, agent);
  assert.equal(await agent.done, 0, agent.output);
  return JSON.parse(fs.readFileSync(trace, 'utf8'));
}

async function answerRequest(portal, text, answer, program) {
  const row = portal.getByRole('row').filter({ hasText: text });
  for (let attempt = 0; attempt < 45; attempt++) {
    await portal.goto(portalUrl('approvals'));
    if (await row.count()) break;
    await portal.waitForTimeout(2000);
  }
  assert.ok(await row.count(), `no request for ${text}\n${program.output}`);
  await row.getByRole('button', { name: /^Actions for request/ }).click();
  await portal.locator('[popover]:popover-open').getByRole('button', { name: answer, exact: true }).click();
  if (answer === 'Deny') {
    const form = portal.locator('.modal.is-active');
    await form.getByLabel('Reason for denial').fill('The project is still in use.');
    await form.getByRole('button', { name: /^Deny/ }).click();
  } else {
    await portal.locator('dialog[open]').getByRole('button', { name: 'Confirm' }).click();
  }
  await portal.waitForLoadState('networkidle');
}

async function refusedDeletion(portal) {
  const steps = await releaseAgent(portal, 'proj-analytics-v2', 'Deny');
  assert.deepEqual(steps.at(-3).detail, { 'proj-analytics-v2': 'refused' });
  pass('delete_project stays refused after a Deny');
}

async function approvedDeletion(portal) {
  const steps = await releaseAgent(portal, 'proj-legacy-billing', 'Approve');
  const step = (text) => steps.find((item) => item.title.includes(text)) ?? assert.fail(`no step "${text}"`);

  assert.equal(step('Plain Bearer token refused').status, 401);
  assert.deepEqual(step('Per-tool Zanzibar filtering').detail, {
    warehouse: {
      release_agent: ['describe_table', 'list_tables', 'whoami'],
      developer_helper: ['describe_table', 'drop_staging_table', 'list_tables', 'run_query', 'whoami'],
    },
    issues: {
      release_agent: ['close_issue', 'create_issue', 'delete_project', 'list_issues', 'whoami'],
      developer_helper: ['close_issue', 'create_issue', 'list_issues', 'whoami'],
    },
  });
  pass('each agent receives its own tool list');

  assert.equal(step('insufficient_scope').status, 403);
  assert.match(step('insufficient_scope').challenge, /scope="issues:read issues:write"/);
  assert.deepEqual(step('The approval covers').detail, { 'proj-legacy-billing': 'deleted', 'proj-checkout': 'refused' });
  pass('the approval deletes one project and no other project');

  assert.deepEqual(step('lumoauth secure').detail, { release_agent: ['get_contract', 'list_vendors', 'whoami'] });
  pass(`the proxy at ${proxyUrl} filters the vendor tools`);
}

/** The Developer Helper drops a staging table after a person approved that table. */
async function approvedTableDrop(portal) {
  const require = createRequire(path.join(root, 'agent/package.json'));
  const { LumoAgent } = require('@lumoauth/agent');
  const helper = new LumoAgent({
    baseUrl: process.env.LUMOAUTH_URL,
    orgId: org,
    clientId: process.env.DEVELOPER_AGENT_CLIENT_ID,
    clientSecret: process.env.DEVELOPER_AGENT_CLIENT_SECRET,
  });
  const address = `${gatewayUrl}/warehouse/mcp`;
  const { accessToken } = await helper.mcp.getTokenDetailed(address);
  const drop = async (table, approval) => {
    const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
    const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');
    const headers = { Authorization: `Bearer ${accessToken}`, ...(approval ? { 'X-LumoAuth-Jit-Token': approval } : {}) };
    const client = new Client({ name: 'toolshed-e2e', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(address), { requestInit: { headers } }));
    try {
      return await client.callTool({ name: 'drop_staging_table', arguments: { table_name: table } });
    } finally {
      await client.close();
    }
  };

  const refused = await drop('staging_events');
  assert.ok(refused.isError);
  assert.match(refused.content[0].text, /authorization_details_hint/);

  await helper.jit.createTask({ name: 'Drop staging_events', type: 'warehouse' });
  const request = helper.jit.requestPermission(
    { type: 'warehouse_maintenance', actions: ['drop_table'], identifier: 'staging_events' },
    { justification: 'Drop staging table staging_events after the replay.' },
  );
  await answerRequest(portal, 'staging_events', 'Approve', { output: '' });
  const approval = await helper.jit.getToken((await request).request_id);
  assert.ok((await drop('staging_backfill_nov', approval)).isError);
  assert.ok(!(await drop('staging_events', approval)).isError);
  await helper.jit.completeTask();
  pass('the approval drops one staging table and no other table');
}

async function signIn(page, email, password) {
  await page.locator('input[name=email]').first().fill(email);
  await page.getByRole('button', { name: 'Continue', exact: true }).first().click();
  const passwordField = page.locator('input[name=_password]');
  const usePassword = page.getByRole('button', { name: 'Use password' });
  await passwordField.or(usePassword).first().waitFor();
  if (await usePassword.isVisible()) await usePassword.click();
  await passwordField.fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).first().click();
}

/** Runs a program that signs the developer in, agrees in the browser, and returns what the program printed. */
async function signedInRun(file) {
  const program = run(file);
  const address = await new Promise((resolve, reject) => {
    const timer = setInterval(() => {
      const found = /^\s+(https?:\S+)$/m.exec(program.output);
      if (found) resolve(found[1]);
      if (found) clearInterval(timer);
    }, 200);
    program.done.then(() => reject(new Error(program.output)));
  });
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(address);
  await signIn(page, developerEmail, process.env.DEVELOPER_PASSWORD);
  const agree = page.getByRole('button', { name: /^(Allow|Approve|Authorize|Continue)/ });
  const done = page.getByText('You can close this window.');
  await done.or(agree).first().waitFor();
  if (await agree.isVisible()) await agree.click();
  await done.waitFor();
  assert.equal(await program.done, 0, program.output);
  await context.close();
  return program.output;
}

/** The seed gave the developer four Warehouse tools. Without them the developer sees none. */
async function developerTools() {
  const serverId = process.env.WAREHOUSE_MCP_SERVER_ID;
  const { id } = (await list('/admin/users')).find((user) => user.email === developerEmail);
  const granted = (await call('GET', `/admin/mcp/servers/${serverId}/grants/users`)).data.find((grant) => grant.user_id === String(id));
  assert.deepEqual(granted?.tools?.toSorted(), ['describe_table', 'list_tables', 'run_query', 'whoami'], 'run `npm run seed` again');

  await call('DELETE', `/admin/mcp/servers/${serverId}/grants/users/${id}`);
  try {
    // The MCP servers remember a decision for 30 seconds.
    await new Promise((resolve) => setTimeout(resolve, 31_000));
    assert.match(await signedInRun('agent/developer.mjs'), /server: none\n/);
    pass('a developer without grants sees no tool');
  } finally {
    await call('PUT', `/admin/mcp/servers/${serverId}/grants/users/${id}`, { tools: granted.tools });
  }
  await new Promise((resolve) => setTimeout(resolve, 31_000));
  const output = await signedInRun('agent/developer.mjs');
  assert.match(output, /server: describe_table, list_tables, run_query, whoami\n/);
  assert.match(output, /v2\.14\.3/);
  pass('the developer signed in and ran a query');
}

/** An agent that acts for the developer receives its own tools, not the developer's. */
async function delegatedCall() {
  const output = await signedInRun('agent/delegate.mjs');
  const { id } = (await list('/admin/users')).find((user) => user.email === developerEmail);
  const agent = `agent_${process.env.RELEASE_AGENT_CLIENT_ID}`;
  for (const name of ['Warehouse', 'Vendor']) {
    assert.match(output, new RegExp(`${name}: delegated token with sub=${id} \\(Alex\\), act\\.sub=${agent} `));
  }
  assert.match(output, new RegExp(`Warehouse: the server sees subject=${id}, actor=${agent}\n`));
  assert.match(output, /Warehouse: tools of the Release Agent acting for Alex: describe_table, list_tables, whoami\n/);
  assert.match(output, /Warehouse: run_query for Alex refused /);
  assert.match(output, /Vendor: tools of the Release Agent acting for Alex: get_contract, list_vendors, whoami\n/);
  assert.match(output, /Vendor: check_sla for Alex refused /);
  pass('the Release Agent acting for the developer gets its own tools, not run_query and check_sla of the developer');
}
