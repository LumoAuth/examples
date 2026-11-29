// End-to-end walkthrough verification for Research Crew.
//
// Modes:
//   node e2e/walkthrough.mjs --check   # Validates manifest, files, config wiring, and local health
//   node e2e/walkthrough.mjs           # Runs the 4-step walkthrough live against running services
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnvFile } from '../seed/admin.mjs';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
loadEnvFile(path.join(ROOT_DIR, '.env'));

const checkOnly = process.argv.includes('--check');
const docUrl = (process.env.DOCUMENT_SERVICE_URL || 'http://localhost:8080').replace(/\/+$/, '');
const crewUrl = (process.env.CREW_API_URL || 'http://localhost:8090').replace(/\/+$/, '');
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
  'USER_ACCESS_TOKEN',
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
  console.error('Run `npm run seed`, `npm run signin`, and `npm run dev`, or run with `--check`.');
  process.exit(1);
}

const docHealth = await probeHealth('document-service', docUrl);
const crewHealth = await probeHealth('crew', crewUrl);
assert.ok(docHealth.ok, `Document service is not healthy at ${docUrl}/health`);
assert.ok(crewHealth.ok, `Crew API is not healthy at ${crewUrl}/health`);

console.log('1. Clearing prior chain events and requesting a market report...');
await fetch(`${docUrl}/api/chain-events`, { method: 'DELETE' });

const runResp = await fetch(`${crewUrl}/api/run-research`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    topic: 'Q4 Nordic Battery Supply Chain',
    includeWriterDenial: false,
  }),
});
const runBody = await runResp.json();
assert.equal(runResp.status, 200, `Crew run failed: ${JSON.stringify(runBody)}`);
assert.match(runBody.traceId, /^[0-9a-f]{32}$/, 'Expected a 32-hex OpenTelemetry trace ID');
assert.ok(runBody.report?.id, 'Expected the Report Writer to publish a market report');
console.log(`   Report published: ${runBody.report.id} (trace ${runBody.traceId})`);

console.log('2. Reading the verified delegation chain of the first document request...');
const feedResp = await fetch(`${docUrl}/api/chain-events`);
const feed = await feedResp.json();
const docEvent = (feed.events || []).find((e) => e.kind === 'document_read');
assert.ok(docEvent, 'Expected a document_read chain event from Document Searcher');
assert.equal(docEvent.allowed, true, 'Document Searcher request should be allowed');
assert.equal(docEvent.actors.length, 2, 'Expected Analyst -> Coordinator -> Searcher (2 actors)');
assert.deepEqual(docEvent.scopes, ['documents:read'], 'Searcher token should be narrowed to documents:read');
assert.equal(docEvent.traceId, runBody.traceId, 'Document read should share the crew trace ID');

if (docHealth.body?.txnTokensReady) {
  assert.equal(docEvent.transactionHops?.length, 3, 'Expected 3 internal transaction token hops');
  assert.ok(
    docEvent.transactionHops.every((hop) => hop.verified),
    'Every internal hop should verify txn_token+jwt',
  );
  console.log(
    `   Verified 2-actor chain (${docEvent.actors.map((a) => a.label).join(' -> ')}) and 3 transaction hops.`,
  );
} else {
  console.log(
    `   Verified 2-actor chain (${docEvent.actors.map((a) => a.label).join(' -> ')}); transaction gateway credentials not set.`,
  );
}

console.log('3. Asking the Report Writer to read a document and verifying refusal...');
const denyResp = await fetch(`${crewUrl}/api/test-writer-read`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ documentId: 'DOC-2026-041' }),
});
const denyBody = await denyResp.json();
assert.equal(denyResp.status, 200, `Writer denial endpoint failed: ${JSON.stringify(denyBody)}`);
assert.equal(denyBody.askResult?.allowed, false, 'Ask API must deny documents:read for Writer');
assert.equal(
  denyBody.delegationRefusal?.refused,
  true,
  'LumoAuth token exchange must refuse delegating documents:read to Writer',
);
assert.equal(
  denyBody.documentServiceStatus,
  403,
  'Go Document Service must answer 403 when Writer presents a reports:write token',
);
console.log('   Writer refused across Ask API, narrowed token exchange, and Go Document Service (403).');

console.log('4. Trace correlation links:');
console.log(`   LumoAuth Audit Logs: ${lumoUrl}/orgs/${orgId}/portal/security/audit-logs`);
console.log(`   Local Jaeger trace:  http://localhost:16686/trace/${runBody.traceId}`);
console.log('\nWalkthrough passed.');
