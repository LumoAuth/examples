#!/usr/bin/env node
/**
 * End-to-end walkthrough verification for Deskmate (Cross App Access / ID-JAG).
 *
 * Modes:
 *   node e2e/walkthrough.mjs --check
 *     Validates project wiring, environment schema, and local health/auth gates.
 *
 *   node e2e/walkthrough.mjs
 *     Checks Organization A and Organization B discovery documents, verifies
 *     that the Wiki API rejects unauthenticated calls, and — when USER_ID_TOKEN
 *     is provided — runs both token exchanges (RFC 8693 ID-JAG -> RFC 7523
 *     jwt-bearer) and reads the Travel Policy from the Wiki API.
 *
 *   node e2e/walkthrough.mjs --expect-refused
 *     Verifies Walkthrough step 3: after removing or pausing the Org A policy,
 *     the ID-JAG request fails with `invalid_target`.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadEnvFile, ROOT_DIR } from '../seed/admin.mjs';

const args = new Set(process.argv.slice(2));
const checkOnly = args.has('--check');
const expectRefused = args.has('--expect-refused');

loadEnvFile();

const DOCS = {
  xaa: 'https://docs.lumoauth.dev/agents/cross-app-access',
  idpRole: 'https://docs.lumoauth.dev/agents/cross-app-access#idp-role--issuing-id-jags',
  resourceRole: 'https://docs.lumoauth.dev/agents/cross-app-access#resource-as-role--accepting-id-jags',
  python: 'https://docs.lumoauth.dev/quickstarts/python',
};

function decodeJwtClaims(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const parse = (p) => {
      const normalized = p.replace(/-/g, '+').replace(/_/g, '/');
      const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
      return JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
    };
    return { header: parse(parts[0]), payload: parse(parts[1]) };
  } catch {
    return null;
  }
}

/** Structured "How this works" CLI tracer: never prints raw secrets or full tokens. */
function traceStep({ step, title, method, url, status, claims, note, docs }) {
  console.log(`\n[${step}] ${title}`);
  if (method && url) {
    console.log(`    Request: ${method} ${url}${status !== undefined ? ` -> HTTP ${status}` : ''}`);
  }
  if (note) console.log(`    Detail:  ${note}`);
  if (claims) {
    const summary = {
      typ: claims.header?.typ,
      alg: claims.header?.alg,
      iss: claims.payload?.iss,
      sub: claims.payload?.sub,
      aud: claims.payload?.aud,
      resource: claims.payload?.resource,
      client_id: claims.payload?.client_id,
      email: claims.payload?.email,
      email_verified: claims.payload?.email_verified,
      scope: claims.payload?.scope,
      act: claims.payload?.act,
    };
    const compact = Object.fromEntries(Object.entries(summary).filter(([, v]) => v !== undefined));
    console.log(`    Claims:  ${JSON.stringify(compact)}`);
  }
  if (docs) console.log(`    Docs:    ${docs}`);
}

function basicAuth(id, secret) {
  return `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}`;
}

async function tryFetch(url, options = {}) {
  try {
    return await fetch(url, options);
  } catch (err) {
    return { networkError: err instanceof Error ? err.message : String(err) };
  }
}

async function runCheckMode() {
  console.log('Deskmate --check mode: validating files, settings, and local wiring.');

  const requiredFiles = [
    '.env.example',
    'compose.yaml',
    'package.json',
    'README.md',
    'app.json',
    'seed/admin.mjs',
    'seed/seed.mjs',
    'assistant/package.json',
    'assistant/app/page.tsx',
    'assistant/app/api/auth/[...lumoauth]/route.ts',
    'assistant/app/api/ask/route.ts',
    'assistant/components/ConfigCheck.tsx',
    'assistant/components/HowThisWorks.tsx',
    'wiki-api/main.py',
    'wiki-api/articles.py',
    'wiki-api/requirements.txt',
  ];

  for (const rel of requiredFiles) {
    const full = path.join(ROOT_DIR, rel);
    assert.ok(fs.existsSync(full), `Missing required file: ${rel}`);
  }
  console.log(`[pass] All ${requiredFiles.length} core files exist.`);

  const envExampleText = fs.readFileSync(path.join(ROOT_DIR, '.env.example'), 'utf8');
  for (const key of [
    'LUMOAUTH_URL',
    'NEXT_PUBLIC_LUMOAUTH_ORG_ID',
    'NEXT_PUBLIC_LUMOAUTH_CLIENT_ID',
    'LUMOAUTH_CLIENT_SECRET',
    'LUMOAUTH_SECRET',
    'WIKI_ORG_ID',
    'WIKI_CLIENT_ID',
    'WIKI_CLIENT_SECRET',
    'WIKI_RESOURCE_URI',
  ]) {
    assert.ok(envExampleText.includes(`${key}=`), `.env.example is missing ${key}`);
  }
  console.log('[pass] .env.example documents every required variable.');

  const hasEnv = fs.existsSync(path.join(ROOT_DIR, '.env'));
  console.log(hasEnv ? '[info] .env file found.' : '[info] No .env file yet (copy .env.example to .env and run `npm run seed`).');

  const wikiApiUrl = (process.env.WIKI_API_URL || 'http://localhost:8001').replace(/\/+$/, '');
  const assistantUrl = `http://localhost:${process.env.ASSISTANT_PORT || 3000}`;

  const healthRes = await tryFetch(`${wikiApiUrl}/health`);
  if ('networkError' in healthRes) {
    console.log(`[skip] Wiki API is not running at ${wikiApiUrl} (${healthRes.networkError}).`);
  } else {
    assert.equal(healthRes.status, 200, `Expected 200 from ${wikiApiUrl}/health`);
    const health = await healthRes.json();
    console.log(`[pass] Wiki API healthy at ${wikiApiUrl} (configured=${Boolean(health.configured)}, articles=${health.article_count}).`);

    const unauthRes = await tryFetch(`${wikiApiUrl}/articles?q=travel`);
    assert.ok(
      !('networkError' in unauthRes) && (unauthRes.status === 401 || unauthRes.status === 503),
      `Unauthenticated GET /articles must return 401 (or 503 before config), got ${'networkError' in unauthRes ? unauthRes.networkError : unauthRes.status}`,
    );
    console.log(`[pass] Unauthenticated GET ${wikiApiUrl}/articles correctly answered HTTP ${unauthRes.status}.`);
  }

  const webRes = await tryFetch(assistantUrl);
  if ('networkError' in webRes) {
    console.log(`[skip] Assistant web app is not running at ${assistantUrl} (${webRes.networkError}).`);
  } else {
    assert.equal(webRes.status, 200, `Expected 200 from ${assistantUrl}`);
    console.log(`[pass] Assistant web app reachable at ${assistantUrl} (HTTP ${webRes.status}).`);
  }

  console.log('\nCheck complete.');
}

async function runLiveWalkthrough() {
  const baseUrl = (process.env.LUMOAUTH_URL || process.env.NEXT_PUBLIC_LUMOAUTH_DOMAIN || 'https://app.lumoauth.dev').replace(/\/+$/, '');
  const idpOrg = process.env.NEXT_PUBLIC_LUMOAUTH_ORG_ID;
  const idpClientId = process.env.NEXT_PUBLIC_LUMOAUTH_CLIENT_ID;
  const idpClientSecret = process.env.LUMOAUTH_CLIENT_SECRET;
  const wikiOrg = process.env.WIKI_ORG_ID;
  const wikiIssuer = (process.env.WIKI_ISSUER || (wikiOrg ? `${baseUrl}/orgs/${wikiOrg}/api/v1` : '')).replace(/\/+$/, '');
  const wikiClientId = process.env.WIKI_CLIENT_ID;
  const wikiClientSecret = process.env.WIKI_CLIENT_SECRET;
  const wikiResourceUri = (process.env.WIKI_RESOURCE_URI || 'http://localhost:8001').replace(/\/+$/, '');
  const wikiApiUrl = (process.env.WIKI_API_URL || wikiResourceUri).replace(/\/+$/, '');

  const missing = [
    ['NEXT_PUBLIC_LUMOAUTH_ORG_ID', idpOrg],
    ['NEXT_PUBLIC_LUMOAUTH_CLIENT_ID', idpClientId],
    ['LUMOAUTH_CLIENT_SECRET', idpClientSecret],
    ['WIKI_ISSUER or WIKI_ORG_ID', wikiIssuer],
    ['WIKI_CLIENT_ID', wikiClientId],
    ['WIKI_CLIENT_SECRET', wikiClientSecret],
  ]
    .filter(([, val]) => !val)
    .map(([name]) => name);

  if (missing.length > 0) {
    console.error('Missing required settings for live walkthrough:\n' + missing.map((m) => `  - ${m}`).join('\n'));
    console.error('Run `node e2e/walkthrough.mjs --check` for offline wiring validation, or fill .env and run `npm run seed`.');
    process.exit(1);
  }

  const idpIssuer = `${baseUrl}/orgs/${idpOrg}/api/v1`;

  // Verify OIDC discovery on both organizations.
  const idpDiscUrl = `${idpIssuer}/.well-known/openid-configuration`;
  const idpDiscRes = await fetch(idpDiscUrl);
  assert.equal(idpDiscRes.status, 200, `Organization A discovery failed (${idpDiscRes.status})`);
  const idpDisc = await idpDiscRes.json();
  assert.ok(
    Array.isArray(idpDisc.grant_types_supported) &&
      idpDisc.grant_types_supported.includes('urn:ietf:params:oauth:grant-type:token-exchange'),
    'Organization A discovery does not advertise token-exchange.',
  );
  traceStep({
    step: '0a',
    title: 'Verified Organization A (IdP) discovery metadata',
    method: 'GET',
    url: idpDiscUrl,
    status: idpDiscRes.status,
    note: `issuer=${idpDisc.issuer}`,
    docs: DOCS.xaa,
  });

  const wikiDiscUrl = `${wikiIssuer}/.well-known/openid-configuration`;
  const wikiDiscRes = await fetch(wikiDiscUrl);
  assert.equal(wikiDiscRes.status, 200, `Organization B discovery failed (${wikiDiscRes.status})`);
  const wikiDisc = await wikiDiscRes.json();
  assert.ok(
    Array.isArray(wikiDisc.grant_types_supported) &&
      wikiDisc.grant_types_supported.includes('urn:ietf:params:oauth:grant-type:jwt-bearer'),
    'Organization B discovery does not advertise jwt-bearer (is xaa_resource_enabled on?).',
  );
  traceStep({
    step: '0b',
    title: 'Verified Organization B (Wiki) discovery metadata',
    method: 'GET',
    url: wikiDiscUrl,
    status: wikiDiscRes.status,
    note: `issuer=${wikiDisc.issuer}, profiles=${JSON.stringify(wikiDisc.authorization_grant_profiles_supported ?? [])}`,
    docs: DOCS.resourceRole,
  });

  // Verify the Wiki API enforces authentication when running.
  const unauthRes = await tryFetch(`${wikiApiUrl}/articles?q=travel+policy`);
  if (!('networkError' in unauthRes)) {
    assert.equal(unauthRes.status, 401, `Wiki API must refuse unauthenticated callers with 401 (got ${unauthRes.status})`);
    console.log(`\n[ok] Wiki API at ${wikiApiUrl} refused unauthenticated request with HTTP 401.`);
  } else {
    console.log(`\n[warn] Wiki API is not reachable at ${wikiApiUrl} (${unauthRes.networkError}).`);
  }

  const userIdToken = process.env.USER_ID_TOKEN?.trim();
  if (!userIdToken) {
    console.log(
      '\nDiscovery and auth checks passed.\n' +
        'To execute the full two-exchange Cross App Access walkthrough from the CLI,\n' +
        'export USER_ID_TOKEN=<Organization A ID token> and re-run `npm run test:e2e`,\n' +
        'or sign in at http://localhost:3000 and ask Deskmate in the browser.',
    );
    return;
  }

  // Step 1: Decode employee's Organization A ID token (never prints raw token).
  const decodedIdToken = decodeJwtClaims(userIdToken);
  assert.ok(decodedIdToken, 'USER_ID_TOKEN is not a valid JWT.');
  traceStep({
    step: '1',
    title: 'Employee ID token issued by Organization A',
    claims: decodedIdToken,
    note: 'Signed by Organization A for Deskmate Assistant.',
    docs: DOCS.xaa,
  });

  // Step 2: RFC 8693 token exchange at Organization A -> ID-JAG.
  const idpTokenUrl = `${idpIssuer}/oauth/token`;
  const idJagRes = await fetch(idpTokenUrl, {
    method: 'POST',
    headers: {
      Authorization: basicAuth(idpClientId, idpClientSecret),
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
      requested_token_type: 'urn:ietf:params:oauth:token-type:id-jag',
      subject_token: userIdToken,
      subject_token_type: 'urn:ietf:params:oauth:token-type:id_token',
      audience: wikiIssuer,
      resource: wikiResourceUri,
      scope: 'wiki:read',
    }).toString(),
  });
  const idJagBody = await idJagRes.json();

  if (expectRefused) {
    assert.ok(!idJagRes.ok, 'Expected Organization A to refuse the grant after removing the policy.');
    assert.equal(idJagBody.error, 'invalid_target', `Expected invalid_target, got ${idJagBody.error}`);
    traceStep({
      step: '2',
      title: 'Policy removal confirmed: Organization A refused the ID-JAG',
      method: 'POST',
      url: idpTokenUrl,
      status: idJagRes.status,
      note: `${idJagBody.error}: ${idJagBody.error_description}`,
      docs: DOCS.idpRole,
    });
    return;
  }

  assert.equal(idJagRes.status, 200, `Organization A refused ID-JAG: ${JSON.stringify(idJagBody)}`);
  assert.equal(idJagBody.issued_token_type, 'urn:ietf:params:oauth:token-type:id-jag');
  assert.equal(idJagBody.token_type, 'N_A');

  const decodedIdJag = decodeJwtClaims(idJagBody.access_token);
  assert.equal(decodedIdJag?.header?.typ, 'oauth-id-jag+jwt');
  assert.equal(decodedIdJag?.payload?.aud, wikiIssuer);
  assert.equal(decodedIdJag?.payload?.client_id, wikiClientId);
  assert.equal(decodedIdJag?.payload?.email_verified, true);

  traceStep({
    step: '2',
    title: 'Organization A issued an identity assertion grant (ID-JAG)',
    method: 'POST',
    url: idpTokenUrl,
    status: idJagRes.status,
    claims: decodedIdJag,
    note: `Single-use assertion valid for ${idJagBody.expires_in}s.`,
    docs: DOCS.idpRole,
  });

  // Step 3: RFC 7523 jwt-bearer redemption at Organization B -> Wiki access token.
  const wikiTokenUrl = `${wikiIssuer}/oauth/token`;
  const wikiTokenRes = await fetch(wikiTokenUrl, {
    method: 'POST',
    headers: {
      Authorization: basicAuth(wikiClientId, wikiClientSecret),
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: idJagBody.access_token,
    }).toString(),
  });
  const wikiTokenBody = await wikiTokenRes.json();
  assert.equal(wikiTokenRes.status, 200, `Organization B refused ID-JAG: ${JSON.stringify(wikiTokenBody)}`);
  assert.equal(wikiTokenBody.refresh_token, undefined, 'ID-JAG redemption must not return a refresh token.');

  const decodedWikiToken = decodeJwtClaims(wikiTokenBody.access_token);
  assert.equal(decodedWikiToken?.payload?.iss, wikiIssuer);
  assert.equal(decodedWikiToken?.payload?.act?.iss, idpIssuer);

  traceStep({
    step: '3',
    title: 'Organization B redeemed the ID-JAG for a Wiki access token (no consent screen)',
    method: 'POST',
    url: wikiTokenUrl,
    status: wikiTokenRes.status,
    claims: decodedWikiToken,
    note: `Scope "${wikiTokenBody.scope}", expires in ${wikiTokenBody.expires_in}s, no refresh token.`,
    docs: DOCS.resourceRole,
  });

  // Step 4: Read matching policy articles from the FastAPI Wiki API.
  const articlesUrl = `${wikiApiUrl}/articles?q=${encodeURIComponent('travel policy')}`;
  const wikiApiRes = await fetch(articlesUrl, {
    headers: {
      Authorization: `Bearer ${wikiTokenBody.access_token}`,
      Accept: 'application/json',
    },
  });
  assert.equal(wikiApiRes.status, 200, `Wiki API rejected token (${wikiApiRes.status})`);
  const wikiData = await wikiApiRes.json();
  assert.ok(Array.isArray(wikiData.articles) && wikiData.articles.length > 0, 'Expected at least one matching article.');
  assert.equal(wikiData.articles[0].slug, 'travel-policy');
  assert.equal(wikiData.caller?.iss, wikiIssuer);
  assert.equal(wikiData.caller?.act?.iss, idpIssuer);

  traceStep({
    step: '4',
    title: 'FastAPI Wiki API verified the Organization B token and returned the Travel Policy',
    method: 'GET',
    url: articlesUrl,
    status: wikiApiRes.status,
    note: `Matched "${wikiData.articles[0].title}" for Org B subject ${wikiData.caller.sub} (act.iss=${wikiData.caller.act.iss}).`,
    docs: DOCS.python,
  });

  console.log('\nWalkthrough passed.');
}

(checkOnly ? runCheckMode() : runLiveWalkthrough()).catch((err) => {
  console.error('\nWalkthrough failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
