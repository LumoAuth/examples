#!/usr/bin/env node
/**
 * End-to-end walkthrough verification for Deskmate (Cross App Access / ID-JAG).
 *
 * Modes:
 *   node e2e/walkthrough.mjs --check
 *     Validates project wiring, environment schema, and local health/auth gates.
 *
 *   node e2e/walkthrough.mjs
 *     The whole walkthrough against both organizations, with both parts running
 *     (`npm run dev`) and the portal trust links in place. Signs the employee in
 *     with a browser, asks for the travel policy, checks the panel, and then runs
 *     the two token requests directly to test what each side refuses.
 *
 *   node e2e/walkthrough.mjs --expect-refused
 *     Walkthrough step 3: after you pause or delete the policy in Organization A,
 *     the same question ends with `invalid_target`.
 *
 * The live modes need `npm install` and `npx playwright install chromium`.
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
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

  // The Wiki API refuses callers without a token of Organization B.
  const unauthRes = await tryFetch(`${wikiApiUrl}/articles?q=travel+policy`);
  assert.ok(!('networkError' in unauthRes), `The Wiki API is not running at ${wikiApiUrl}. Start both parts with \`npm run dev\`.`);
  assert.equal(unauthRes.status, 401, `Wiki API must refuse unauthenticated callers with 401 (got ${unauthRes.status})`);
  console.log(`\n[ok] The Wiki API refused a request without a token with HTTP 401.`);

  if (process.env.LUMOAUTH_IDP_API_KEY && process.env.WIKI_API_KEY) {
    const seed = spawnSync(process.execPath, [path.join(ROOT_DIR, 'seed/seed.mjs')], { encoding: 'utf8' });
    assert.equal(seed.status, 0, `The seed script failed: ${seed.stderr}`);
    assert.ok(!seed.stdout.includes('[created]'), `Another seed run created something:\n${seed.stdout}`);
    console.log('[ok] Another seed run created nothing.');
  }

  // Walkthrough steps 1 and 2, in a browser.
  const assistantUrl = `http://localhost:${process.env.ASSISTANT_PORT || 3000}`;
  const password = process.env.TEST_USER_PASSWORD;
  assert.ok(password, 'TEST_USER_PASSWORD is empty. The seed script prints it once, when it creates the employee.');
  const { chromium } = await import('playwright').catch(() => {
    throw new Error('Run `npm install` and `npx playwright install chromium` first.');
  });
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    const refusedAsk = await fetch(`${assistantUrl}/api/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'travel' }),
    });
    assert.equal(refusedAsk.status, 401, `POST /api/ask without a session must answer 401 (got ${refusedAsk.status})`);

    await page.goto(assistantUrl);
    await page.getByRole('link', { name: 'Sign in with Organization A' }).click();
    await signInAsEmployee(page, process.env.TEST_USER_EMAIL || 'alex.morgan@northwind-labs.example', password);
    // Organization A asks once whether Deskmate may sign the employee in. The wiki never asks.
    const authorize = page.getByRole('button', { name: 'Authorize', exact: true });
    const askBox = page.getByPlaceholder('Ask about Northwind Labs wiki policies…');
    await authorize.or(askBox).first().waitFor();
    if (await authorize.isVisible()) await authorize.click();
    await askBox.waitFor();
    console.log('[ok] The employee signed in to Deskmate through Organization A.');

    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith('/api/ask')),
      page.getByRole('button', { name: 'What did the wiki say about the travel policy?' }).click(),
    ]);
    const answer = await response.json();

    if (expectRefused) {
      assert.equal(answer.ok, false, 'Organization A still issues an assertion. Pause or delete the policy first.');
      await page.getByText('invalid_target').first().waitFor();
      console.log(`[ok] Organization A refused step 2: ${answer.steps[1].error}`);
      console.log('\nWalkthrough passed (policy refused).');
      return;
    }

    assert.ok(answer.ok, `Deskmate did not answer: ${answer.error}\n${answer.hint ?? ''}`);
    await page.getByText('Corporate Travel Policy').first().waitFor();
    assert.equal(answer.articles[0].slug, 'travel-policy');
    const jag = answer.steps[1].decodedToken;
    assert.equal(jag.header.typ, 'oauth-id-jag+jwt');
    assert.equal(jag.payload.aud, wikiIssuer);
    assert.equal(jag.payload.client_id, wikiClientId);
    assert.equal(jag.payload.email_verified, true);
    assert.equal(jag.payload.scope, 'wiki:read');
    const wikiToken = answer.steps[2].decodedToken;
    assert.equal(wikiToken.header.typ, 'at+jwt');
    assert.equal(wikiToken.payload.iss, wikiIssuer);
    assert.equal(wikiToken.payload.act?.iss, idpIssuer);
    assert.deepEqual([wikiToken.payload.aud].flat(), [wikiResourceUri]);
    assert.equal(answer.caller.iss, wikiIssuer);
    console.log('[ok] Deskmate answered with the travel policy, and the panel shows the ID-JAG and the wiki token.');

    const rawToken = /eyJ[\w-]+\.eyJ[\w-]+\.[\w-]+/;
    assert.ok(!rawToken.test(JSON.stringify(answer)) && !rawToken.test(await page.content()), 'A raw token reached the browser.');
    const cookie = (await context.cookies(assistantUrl)).find((c) => c.name === 'lumo_session');
    assert.ok(cookie?.httpOnly, 'The session cookie must be httpOnly.');
    console.log('[ok] No raw token reached the browser, and the session cookie is httpOnly.');

    await checkRefusals({
      idToken: readIdToken(cookie.value, process.env.LUMOAUTH_SECRET),
      idpTokenUrl: `${idpIssuer}/oauth/token`,
      wikiTokenUrl: `${wikiIssuer}/oauth/token`,
      idpAuth: basicAuth(idpClientId, idpClientSecret),
      wikiAuth: basicAuth(wikiClientId, wikiClientSecret),
      wikiIssuer,
      wikiResourceUri,
      wikiApiUrl,
    });

    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.getByRole('link', { name: 'Sign in with Organization A' }).waitFor();
    console.log('[ok] Sign-out ended the session.');
  } finally {
    await browser.close();
  }

  console.log(
    '\nWalkthrough passed. For step 3, pause the policy in Organization A and run\n' +
      '`npm run test:e2e -- --expect-refused`.',
  );
}

/** Fills in the hosted sign-in page of Organization A. */
async function signInAsEmployee(page, email, password) {
  const cookieBanner = page.getByRole('button', { name: 'Necessary only' });
  await page.locator('input[name=email]').first().waitFor();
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

/** Opens the session cookie with LUMOAUTH_SECRET, as the server does in assistant/lib/session.ts. */
function readIdToken(cookieValue, secret) {
  const [iv, sealed] = cookieValue.split('.').map((part) => Buffer.from(part, 'base64url'));
  const key = crypto.createHash('sha256').update(secret).digest();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(sealed.subarray(-16));
  const text = Buffer.concat([decipher.update(sealed.subarray(0, -16)), decipher.final()]).toString('utf8');
  return JSON.parse(text).idToken;
}

/** What each side must refuse, tested with the two token requests that Deskmate makes. */
async function checkRefusals(t) {
  const post = async (url, authorization, form) => {
    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: authorization, 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams(form).toString(),
    });
    return { status: res.status, body: await res.json() };
  };
  const askForGrant = (change = {}) =>
    post(t.idpTokenUrl, t.idpAuth, {
      grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
      requested_token_type: 'urn:ietf:params:oauth:token-type:id-jag',
      subject_token: t.idToken,
      subject_token_type: 'urn:ietf:params:oauth:token-type:id_token',
      audience: t.wikiIssuer,
      resource: t.wikiResourceUri,
      scope: 'wiki:read',
      ...change,
    });
  const redeem = (assertion) =>
    post(t.wikiTokenUrl, t.wikiAuth, { grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion });

  const otherTarget = await askForGrant({ audience: 'https://other-wiki.example.com' });
  assert.equal(otherTarget.body.error, 'invalid_target', `A target without a policy: ${JSON.stringify(otherTarget)}`);
  console.log('[ok] Organization A refused a target that has no policy with invalid_target.');

  const otherScope = await askForGrant({ scope: 'wiki:write' });
  assert.equal(otherScope.body.error, 'invalid_scope', `A scope outside the policy: ${JSON.stringify(otherScope)}`);
  console.log('[ok] Organization A refused a scope outside the policy with invalid_scope.');

  const grant = await askForGrant();
  assert.equal(grant.status, 200, JSON.stringify(grant.body));
  const first = await redeem(grant.body.access_token);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.refresh_token, undefined, 'The redemption must return no refresh token.');
  const second = await redeem(grant.body.access_token);
  assert.equal(second.body.error, 'invalid_grant', `A second use of one assertion: ${JSON.stringify(second)}`);
  console.log('[ok] Organization B returned no refresh token and refused a second use of the assertion.');

  for (const [name, token] of [
    ['an ID token of Organization A', t.idToken],
    ['the assertion itself', grant.body.access_token],
    ['a changed wiki token', `${first.body.access_token.slice(0, -6)}AAAAAA`],
  ]) {
    const res = await fetch(`${t.wikiApiUrl}/articles`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(res.status, 401, `The Wiki API must refuse ${name} (got ${res.status})`);
  }
  console.log('[ok] The Wiki API refused an ID token, the assertion and a changed token.');
}

(checkOnly ? runCheckMode() : runLiveWalkthrough()).catch((err) => {
  console.error('\nWalkthrough failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
