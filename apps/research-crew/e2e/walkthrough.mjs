// End-to-end walkthrough verification for Research Crew.
//
// Modes:
//   node e2e/walkthrough.mjs --check   # Validates manifest, files, config wiring, and local health
//   node e2e/walkthrough.mjs           # Runs the walkthrough live against running services.
//                                      # With ANALYST_EMAIL, ANALYST_PASSWORD and Playwright it uses
//                                      # the chain view in a browser (see e2e/browser.mjs). Without
//                                      # them it calls the services with USER_ACCESS_TOKEN.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnvFile } from '../seed/admin.mjs';
import { openChainView } from './browser.mjs';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
loadEnvFile(path.join(ROOT_DIR, '.env'));

const checkOnly = process.argv.includes('--check');
const docUrl = (process.env.DOCUMENT_SERVICE_URL || 'http://localhost:8080').replace(/\/+$/, '');
const crewUrl = (process.env.CREW_API_URL || 'http://localhost:8090').replace(/\/+$/, '');
const webUrl = `http://localhost:${process.env.WEB_PORT || 5173}`;
const lumoUrl = (process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
const orgId = (process.env.LUMOAUTH_ORG_ID || '').trim();

function checkManifestAndFiles() {
  const appJsonPath = path.join(ROOT_DIR, 'app.json');
  const appJson = JSON.parse(fs.readFileSync(appJsonPath, 'utf8'));
  assert.ok(Array.isArray(appJson.parts) && appJson.parts.length === 3, 'app.json must list 3 parts');

  const requiredFiles = [
    'README.md',
    appJson.envFile,
    appJson.compose,
    appJson.seed?.file,
    appJson.e2e?.file,
    'e2e/browser.mjs',
    ...appJson.parts.flatMap((part) => part.files.map((f) => (typeof f === 'string' ? f : f.path))),
  ].filter(Boolean);

  for (const rel of requiredFiles) {
    const full = path.join(ROOT_DIR, rel);
    assert.ok(fs.existsSync(full), `Missing file named in app.json: ${rel}`);
  }

  const envExample = fs.readFileSync(path.join(ROOT_DIR, '.env.example'), 'utf8');
  for (const entry of appJson.env ?? []) {
    const name = typeof entry === 'string' ? entry : entry.name;
    assert.ok(
      envExample.includes(`${name}=`),
      `.env.example is missing ${name} listed in app.json`,
    );
  }

  const composeText = fs.readFileSync(path.join(ROOT_DIR, 'compose.yaml'), 'utf8');
  for (const svc of ['document-service:', 'crew:', 'web:']) {
    assert.ok(composeText.includes(svc), `compose.yaml is missing service ${svc}`);
  }

  console.log(`Manifest and file wiring OK (${requiredFiles.length} referenced files verified).`);
}

async function probeHealth(name, url) {
  try {
    const resp = await fetch(`${url}/health`);
    if (!resp.ok) return { reachable: true, ok: false, status: resp.status };
    const body = await resp.json();
    return { reachable: true, ok: true, status: resp.status, body };
  } catch {
    return { reachable: false, ok: false };
  }
}

if (checkOnly) {
  checkManifestAndFiles();

  const [docProbe, crewProbe] = await Promise.all([
    probeHealth('document-service', docUrl),
    probeHealth('crew', crewUrl),
  ]);

  console.log(
    `Local probe — document-service (${docUrl}): ${
      docProbe.reachable ? `HTTP ${docProbe.status}` : 'not running (expected in offline --check)'
    }`,
  );
  console.log(
    `Local probe — crew (${crewUrl}): ${
      crewProbe.reachable ? `HTTP ${crewProbe.status}` : 'not running (expected in offline --check)'
    }`,
  );
  process.exit(0);
}

// Live end-to-end walkthrough against running services and a seeded LumoAuth organization.
checkManifestAndFiles();

const missingLiveEnv = [
  'LUMOAUTH_ORG_ID',
  'COORDINATOR_CLIENT_ID',
  'COORDINATOR_CLIENT_SECRET',
  'SEARCHER_CLIENT_ID',
  'SEARCHER_CLIENT_SECRET',
  'WAREHOUSE_READER_CLIENT_ID',
  'WAREHOUSE_READER_CLIENT_SECRET',
  'WRITER_CLIENT_ID',
  'WRITER_CLIENT_SECRET',
].filter((k) => !(process.env[k] || '').trim());

if (missingLiveEnv.length > 0) {
  console.error(
    `Cannot run live walkthrough without populated .env variables: ${missingLiveEnv.join(', ')}`,
  );
  console.error('Run `npm run seed` and `npm run dev`, or run with `--check`.');
  process.exit(1);
}

const docHealth = await probeHealth('document-service', docUrl);
const crewHealth = await probeHealth('crew', crewUrl);
assert.ok(docHealth.ok, `Document service is not healthy at ${docUrl}/health`);
assert.ok(crewHealth.ok, `Crew API is not healthy at ${crewUrl}/health`);
assert.deepEqual([...docHealth.body.missingEnv, ...crewHealth.body.missingEnv], [], 'Settings are missing');

/** Calls a service and returns { status, body }. */
async function send(method, url, { token, json } = {}) {
  const resp = await fetch(url, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(json ? { 'Content-Type': 'application/json' } : {}),
    },
    body: json ? JSON.stringify(json) : undefined,
  });
  return { status: resp.status, body: await resp.json().catch(() => null) };
}

console.log('1. Calling both services without a token...');
for (const [method, url] of [
  ['POST', `${crewUrl}/api/run-research`],
  ['POST', `${crewUrl}/api/test-writer-read`],
  ['GET', `${docUrl}/api/documents`],
  ['GET', `${docUrl}/api/chain-events`],
  ['POST', `${docUrl}/api/chain-events`],
  ['DELETE', `${docUrl}/api/chain-events`],
]) {
  assert.equal((await send(method, url, { json: method === 'POST' ? {} : undefined })).status, 401, `${method} ${url}`);
}
console.log('   Each request was refused with 401.');

const view = await openChainView({
  webUrl,
  email: (process.env.ANALYST_EMAIL || '').trim(),
  password: process.env.ANALYST_PASSWORD || '',
});
let token = view ? view.token() : (process.env.USER_ACCESS_TOKEN || '').trim();
if (!view && !token) {
  console.error('Set ANALYST_EMAIL and ANALYST_PASSWORD (with Playwright installed), or USER_ACCESS_TOKEN from `npm run signin`.');
  process.exit(1);
}

try {
  // Remove the events of earlier runs.
  assert.equal((await send('DELETE', `${docUrl}/api/chain-events`, { token })).status, 200, 'Is the analyst token expired?');
  console.log(`2. Requesting a market report (${view ? 'in the chain view' : 'through the crew API'}, mode ${crewHealth.body.llmMode})...`);
  if (view) {
    const chainText = await view.requestReport();
    for (const expected of ['Research Coordinator', 'Document Searcher', 'dropped warehouse:query, reports:write', 'Hop 3: blob-storage', 'verified (']) {
      assert.ok(chainText.includes(expected), `The chain view does not show "${expected}":\n${chainText}`);
    }
  } else {
    const run = await send('POST', `${crewUrl}/api/run-research`, { token, json: { topic: 'Q4 Nordic Battery Supply Chain' } });
    assert.equal(run.status, 200, `Crew run failed: ${JSON.stringify(run.body)}`);
  }

  console.log('3. Reading the verified delegation chain of the first document request...');
  const feed = (await send('GET', `${docUrl}/api/chain-events`, { token })).body;
  const docEvent = feed.events.filter((e) => e.kind === 'document_read').at(-1);
  assert.ok(docEvent?.allowed, 'Expected an allowed document_read event from Document Searcher');
  assert.deepEqual(docEvent.actors.map((a) => a.label), ['Research Coordinator', 'Document Searcher']);
  assert.deepEqual(docEvent.scopes, ['documents:read'], 'Searcher token should be narrowed to documents:read');
  assert.match(docEvent.traceId, /^[0-9a-f]{32}$/);
  assert.equal(docEvent.transactionHops?.length, 3, 'Expected 3 internal transaction token hops');
  assert.ok(docEvent.transactionHops.every((hop) => hop.verified), 'Every internal hop should verify txn_token+jwt');
  const report = feed.reports[0];
  assert.equal(report?.traceId, docEvent.traceId, 'The report and the document request should share the trace ID');
  console.log(`   Analyst -> ${docEvent.actors.map((a) => a.label).join(' -> ')}, and 3 transaction hops.`);
  console.log(`   Report published: ${report.id}`);

  console.log('4. Asking the Report Writer to read a document...');
  if (view) {
    const pageText = await view.askWriterToRead();
    for (const expected of ['Ask API checks whether Writer may read', 'LumoAuth refuses narrowed token exchange', 'insufficient_scope']) {
      assert.ok(pageText.includes(expected), `The chain view does not show "${expected}"`);
    }
  }
  const denial = await send('POST', `${crewUrl}/api/test-writer-read`, { token, json: {} });
  assert.equal(denial.status, 200, `Writer test failed: ${JSON.stringify(denial.body)}`);
  assert.equal(denial.body.askResult?.allowed, false, 'Ask API must deny documents:read for Writer');
  assert.equal(denial.body.delegationRefusal?.refused, true, 'LumoAuth must refuse documents:read for Writer');
  assert.equal(denial.body.documentServiceStatus, 403, 'The document service must refuse a reports:write token');
  console.log(`   Refused by the Ask API, by the token exchange (${denial.body.delegationRefusal.code}), and by the document service (403).`);

  console.log('5. Trying the analyst token and a changed token directly at the document service...');
  assert.equal((await send('GET', `${docUrl}/api/documents`, { token })).status, 401, 'The analyst token has another audience');
  const [head, payload, signature] = token.split('.');
  const forged = `${head}.${payload}.${signature.startsWith('A') ? 'B' : 'A'}${signature.slice(1)}`;
  assert.equal((await send('GET', `${docUrl}/api/chain-events`, { token: forged })).status, 401, 'A forged token');
  const foreign = await send('POST', `${crewUrl}/api/run-research`, { token: forged, json: {} });
  assert.equal(foreign.status, 403, 'LumoAuth must refuse to exchange a forged token');
  console.log('   Both were refused.');

  if (view) {
    await view.signOut();
    console.log('6. Signed out of the chain view.');
  }

  const auditUrl = `${lumoUrl}/orgs/${orgId}/portal/audit-logs?search=${docEvent.traceId}`;
  console.log(`\nAudit logs of this trace: ${auditUrl}`);
  console.log(`Jaeger (with the tracing profile): http://localhost:16686/trace/${docEvent.traceId}`);
  console.log('\nWalkthrough passed.');
} finally {
  await view?.close();
}
