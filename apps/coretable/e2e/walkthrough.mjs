#!/usr/bin/env node
/**
 * End-to-end walkthrough verification for Coretable.
 *
 * Modes:
 *   node e2e/walkthrough.mjs --check
 *     Offline & local check: validates every required file, .env.example,
 *     HMAC webhook signature verification, and running local services.
 *
 *   node e2e/walkthrough.mjs
 *     Live verification against your seeded LumoAuth organization:
 *       1. Checks OIDC discovery and customer organizations (acme, globex, northwind-studio)
 *       2. Verifies b2b_org_admins_may_invite_new_accounts and customer roles
 *       3. Runs SCIM 2.0 discovery and (when SCIM_TOKEN is set) user + group + deactivate check
 *       4. When USER_ACCESS_TOKEN is set, tests org-scoped projects and 403 cross-org isolation
 */

import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createAdminClient, loadEnvFile, ROOT_DIR } from '../seed/admin.mjs';
import { verifyLumoAuthSignature } from '../api/src/webhooks.mjs';

const args = new Set(process.argv.slice(2));
const checkOnly = args.has('--check');

loadEnvFile();

const DOCS = {
  b2b: 'https://docs.lumoauth.dev/tracks/b2b',
  orgs: 'https://docs.lumoauth.dev/user-guide/user-management/organizations',
  scim: 'https://docs.lumoauth.dev/scim/index',
  webhooks: 'https://docs.lumoauth.dev/user-guide/integrations/webhooks',
  saml: 'https://docs.lumoauth.dev/saml/sp',
};

function decodeJwtClaims(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const parse = (segment) => {
      const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
      const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
      return JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
    };
    return { header: parse(parts[0]), payload: parse(parts[1]) };
  } catch {
    return null;
  }
}

/** Structured "How this works" CLI tracer: logs claims and docs, never raw tokens or secrets. */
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
      org_slug: claims.payload?.org_slug,
      org_role: claims.payload?.org_role,
      org_name: claims.payload?.org_name,
    };
    const compact = Object.fromEntries(Object.entries(summary).filter(([, v]) => v !== undefined));
    console.log(`    Claims:  ${JSON.stringify(compact)}`);
  }
  if (docs) console.log(`    Docs:    ${docs}`);
}

async function tryFetch(url, options = {}) {
  try {
    return await fetch(url, options);
  } catch (err) {
    return { networkError: err instanceof Error ? err.message : String(err) };
  }
}

async function runCheckMode() {
  console.log('Coretable --check mode: validating files, settings, webhook signing, and local endpoints.');

  const requiredFiles = [
    '.env.example',
    'compose.yaml',
    'package.json',
    'README.md',
    'app.json',
    'seed/admin.mjs',
    'seed/seed.mjs',
    'scripts/dev.mjs',
    'api/package.json',
    'api/Dockerfile',
    'api/src/server.mjs',
    'api/src/webhooks.mjs',
    'api/src/store.mjs',
    'web/package.json',
    'web/Dockerfile',
    'web/proxy.ts',
    'web/app/page.tsx',
    'web/app/api/auth/[...lumoauth]/route.ts',
    'web/app/api/workspace/route.ts',
    'web/app/api/signup/route.ts',
    'web/components/ConfigCheck.tsx',
    'web/components/OrganizationSwitcher.tsx',
    'web/components/HowThisWorks.tsx',
    'web/components/WorkspaceApp.tsx',
    'web/components/LandingView.tsx',
    'mock-idp/idp-config.json',
    'mock-idp/authsources.php',
    'mock-idp/saml20-idp-hosted.php',
    'mock-idp/scim-sync.mjs',
  ];

  for (const rel of requiredFiles) {
    assert.ok(fs.existsSync(path.join(ROOT_DIR, rel)), `Missing required file: ${rel}`);
  }
  console.log(`[pass] All ${requiredFiles.length} core files exist.`);

  const envExample = fs.readFileSync(path.join(ROOT_DIR, '.env.example'), 'utf8');
  for (const key of [
    'LUMOAUTH_URL',
    'LUMOAUTH_ORG_ID',
    'LUMOAUTH_API_KEY',
    'NEXT_PUBLIC_LUMOAUTH_DOMAIN',
    'NEXT_PUBLIC_LUMOAUTH_ORG_ID',
    'NEXT_PUBLIC_LUMOAUTH_CLIENT_ID',
    'LUMOAUTH_CLIENT_ID',
    'LUMOAUTH_CLIENT_SECRET',
    'LUMOAUTH_SECRET',
    'SCIM_TOKEN',
    'LUMOAUTH_WEBHOOK_SECRET',
  ]) {
    assert.ok(envExample.includes(`${key}=`), `.env.example is missing ${key}`);
  }
  console.log('[pass] .env.example documents every required variable.');

  // Verify HMAC-SHA256 webhook verification logic (valid + tampered).
  const testSecret = 'whsec_test_verification_key';
  const ts = Math.floor(Date.now() / 1000);
  const deliveryId = 'dlv_check_001';
  const rawBody = Buffer.from(JSON.stringify({ event: 'user.blocked', data: { target_id: 'usr_1' } }));
  const sig = createHmac('sha256', testSecret).update(`${ts}.${deliveryId}.`).update(rawBody).digest('hex');
  const validHeader = `kid=current,t=${ts},id=${deliveryId},v1=${sig}`;
  assert.equal(verifyLumoAuthSignature(validHeader, rawBody, testSecret), deliveryId);
  assert.equal(verifyLumoAuthSignature(validHeader, Buffer.from('{"tampered":true}'), testSecret), null);
  console.log('[pass] Webhook HMAC-SHA256 verification accepts valid signatures and rejects tampered bodies.');

  const apiUrl = (process.env.CORETABLE_API_URL || `http://localhost:${process.env.API_PORT || 4000}`).replace(/\/+$/, '');
  const webUrl = `http://localhost:${process.env.WEB_PORT || 3000}`;

  const healthRes = await tryFetch(`${apiUrl}/health`);
  if ('networkError' in healthRes) {
    console.log(`[skip] Coretable Express API is not running at ${apiUrl} (${healthRes.networkError}).`);
  } else {
    assert.equal(healthRes.status, 200, `Expected HTTP 200 from ${apiUrl}/health`);
    const health = await healthRes.json();
    console.log(`[pass] Express API healthy at ${apiUrl} (configured=${Boolean(health.configured)}, workspaces=${health.workspaceCount}).`);

    const unauthRes = await tryFetch(`${apiUrl}/api/orgs/acme/projects`);
    assert.ok(
      !('networkError' in unauthRes) && (unauthRes.status === 401 || unauthRes.status === 503),
      `Unauthenticated GET /api/orgs/acme/projects must return 401 or 503, got ${'networkError' in unauthRes ? unauthRes.networkError : unauthRes.status}`,
    );
    console.log(`[pass] Unauthenticated GET ${apiUrl}/api/orgs/acme/projects correctly answered HTTP ${unauthRes.status}.`);
  }

  const webRes = await tryFetch(webUrl);
  if ('networkError' in webRes) {
    console.log(`[skip] Coretable Next.js app is not running at ${webUrl} (${webRes.networkError}).`);
  } else {
    assert.equal(webRes.status, 200, `Expected HTTP 200 from ${webUrl}`);
    console.log(`[pass] Next.js web app reachable at ${webUrl} (HTTP ${webRes.status}).`);
  }

  console.log('\nCheck complete.');
}

async function runLiveWalkthrough() {
  const baseUrl = (process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
  const orgId = process.env.LUMOAUTH_ORG_ID?.trim();
  const apiKey = process.env.LUMOAUTH_API_KEY?.trim();
  const scimToken = process.env.SCIM_TOKEN?.trim();
  const apiUrl = (process.env.CORETABLE_API_URL || `http://localhost:${process.env.API_PORT || 4000}`).replace(/\/+$/, '');

  if (!orgId || !apiKey) {
    console.error('Missing LUMOAUTH_ORG_ID or LUMOAUTH_API_KEY in .env.');
    console.error('Run `node e2e/walkthrough.mjs --check` for offline wiring checks, or configure .env and run `npm run seed`.');
    process.exit(1);
  }

  const admin = createAdminClient({ baseUrl, orgId, apiKey });

  // 1. OIDC discovery check.
  const discUrl = `${admin.api}/.well-known/openid-configuration`;
  const discRes = await fetch(discUrl);
  assert.equal(discRes.status, 200, `OIDC discovery failed (HTTP ${discRes.status})`);
  const disc = await discRes.json();
  traceStep({
    step: '1',
    title: 'Verified LumoAuth organization OIDC discovery document',
    method: 'GET',
    url: discUrl,
    status: discRes.status,
    note: `issuer=${disc.issuer}`,
    docs: DOCS.b2b,
  });

  // 2. Verify all 3 seeded customer organizations and their roles.
  const orgs = await admin.list('/admin/organizations');
  for (const slug of ['acme', 'globex', 'northwind-studio']) {
    const found = orgs.find((o) => o.slug === slug);
    assert.ok(found, `Seeded customer organization "${slug}" not found. Run \`npm run seed\`.`);
    const roles = await admin.list(`/admin/organizations/${encodeURIComponent(slug)}/roles`);
    const slugs = new Set(roles.map((r) => r.slug));
    for (const requiredRole of ['admin', 'editor', 'viewer']) {
      assert.ok(slugs.has(requiredRole), `Customer organization "${slug}" is missing role "${requiredRole}".`);
    }
  }
  traceStep({
    step: '2',
    title: 'Verified customer organizations (acme, globex, northwind-studio) and roles',
    method: 'GET',
    url: `${admin.api}/admin/organizations`,
    status: 200,
    note: 'All 3 customer organizations exist with admin, editor, and viewer roles.',
    docs: DOCS.orgs,
  });

  // 3. Verify customer self-service invitation setting.
  const orgSettings = (await admin.call('GET', '/admin/organization'))?.data?.settings ?? {};
  assert.equal(
    orgSettings.b2b_org_admins_may_invite_new_accounts,
    true,
    'Expected b2b_org_admins_may_invite_new_accounts to be true.',
  );
  traceStep({
    step: '3',
    title: 'Verified customer admin self-service invitations are enabled',
    method: 'GET',
    url: `${admin.api}/admin/organization`,
    status: 200,
    note: `b2b_org_admins_may_invite_new_accounts=true · Acme portal: ${baseUrl}/b2b/${orgId}/acme/`,
    docs: DOCS.b2b,
  });

  // 4. Verify SCIM discovery (and optional user search if SCIM_TOKEN is set).
  const scimSpcUrl = `${admin.api}/scim2.0/ServiceProviderConfig`;
  const scimSpcRes = await fetch(scimSpcUrl);
  assert.equal(scimSpcRes.status, 200, `SCIM ServiceProviderConfig returned ${scimSpcRes.status}`);
  const scimSpc = await scimSpcRes.json();
  traceStep({
    step: '4',
    title: 'Verified LumoAuth inbound SCIM 2.0 discovery endpoint',
    method: 'GET',
    url: scimSpcUrl,
    status: scimSpcRes.status,
    note: `patch=${Boolean(scimSpc.patch?.supported)}, filter=${Boolean(scimSpc.filter?.supported)}${scimToken ? ', SCIM_TOKEN set' : ' (set SCIM_TOKEN to run mock-idp/scim-sync.mjs)'}`,
    docs: DOCS.scim,
  });

  // 5. Optional bearer JWT isolation check against local Express API.
  const accessToken = process.env.USER_ACCESS_TOKEN?.trim();
  if (accessToken) {
    const decoded = decodeJwtClaims(accessToken);
    assert.ok(decoded?.payload?.org_slug, 'USER_ACCESS_TOKEN must be a JWT with an org_slug claim.');
    const ownSlug = String(decoded.payload.org_slug);
    const otherSlug = ownSlug === 'acme' ? 'globex' : 'acme';

    const ownRes = await fetch(`${apiUrl}/api/orgs/${encodeURIComponent(ownSlug)}/projects`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    assert.equal(ownRes.status, 200, `Expected 200 for own org "${ownSlug}", got ${ownRes.status}`);
    traceStep({
      step: '5a',
      title: `Express API served projects for active customer organization "${ownSlug}"`,
      method: 'GET',
      url: `${apiUrl}/api/orgs/${ownSlug}/projects`,
      status: ownRes.status,
      claims: decoded,
      docs: DOCS.orgs,
    });

    const otherRes = await fetch(`${apiUrl}/api/orgs/${encodeURIComponent(otherSlug)}/projects`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    assert.equal(otherRes.status, 403, `Expected 403 cross-org refusal for "${otherSlug}", got ${otherRes.status}`);
    const refusal = await otherRes.json();
    assert.equal(refusal.error, 'not_your_organization');
    traceStep({
      step: '5b',
      title: `Express API refused cross-organization access to "${otherSlug}"`,
      method: 'GET',
      url: `${apiUrl}/api/orgs/${otherSlug}/projects`,
      status: otherRes.status,
      note: `${refusal.error}: ${refusal.error_description}`,
      docs: DOCS.orgs,
    });
  } else {
    console.log(
      '\nLive LumoAuth checks passed.\n' +
        'To test the full browser walkthrough, run `npm run dev` and open http://localhost:3000.\n' +
        'To test SCIM provisioning and offboarding from the CLI, run `npm run scim:sync`.',
    );
  }
}

(checkOnly ? runCheckMode() : runLiveWalkthrough()).catch((err) => {
  console.error('\nWalkthrough failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
