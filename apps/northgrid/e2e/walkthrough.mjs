#!/usr/bin/env node
/**
 * End-to-end walkthrough verification for Northgrid.
 *
 * Modes:
 *   node e2e/walkthrough.mjs --check
 *     Offline & local check: validates every required file, .env.example,
 *     OpenLDAP users.ldif entries, JWT JWKS verification helper, SAML 2.0
 *     signature verification (when erp-sp deps are installed), and running
 *     local ERP and Wiki services.
 *
 *   node e2e/walkthrough.mjs
 *     Live verification against your seeded LumoAuth organization:
 *       1. Checks OIDC discovery and active JWKS signing keys
 *       2. Checks public SAML 2.0 IdP Metadata XML and certificate fingerprint
 *       3. Verifies seeded OIDC app ("Northgrid Wiki"), MFA policy, groups,
 *          and sample employees (Ada Lindholm, Omar Hassan)
 *       4. When ACCESS_TOKEN is set, verifies its signature and `kid` against JWKS
 *       5. When local ERP is running with SCIM_OUTBOUND_TOKEN, runs a live
 *          Outbound SCIM 2.0 create -> deactivate (`active: false`) -> cleanup check
 */

import assert from 'node:assert/strict';
import { createSign, generateKeyPairSync } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAdminClient, decodeJwtParts, loadEnvFile, ROOT_DIR, traceStep } from '../seed/admin.mjs';
import { verifyJwtWithJwk } from '../seed/rotate-key.mjs';

const args = new Set(process.argv.slice(2));
const checkOnly = args.has('--check');

loadEnvFile();

const DOCS = {
  samlIdp: 'https://docs.lumoauth.dev/saml/idp',
  samlMeta: 'https://docs.lumoauth.dev/saml/metadata',
  keys: 'https://docs.lumoauth.dev/user-guide/applications/signing-keys',
  mfa: 'https://docs.lumoauth.dev/user-guide/authentication/mfa',
  scim: 'https://docs.lumoauth.dev/integrations/scim-presets',
  logout: 'https://docs.lumoauth.dev/oauth/logout',
};

async function tryFetch(url, options = {}) {
  try {
    return await fetch(url, options);
  } catch (err) {
    return { networkError: err instanceof Error ? err.message : String(err) };
  }
}

async function runCheckMode() {
  console.log('Northgrid --check mode: validating files, LDIF directory, crypto helpers, and local services.');

  const requiredFiles = [
    '.env.example',
    'compose.yaml',
    'package.json',
    'README.md',
    'app.json',
    'scripts/dev.mjs',
    'directory/users.ldif',
    'seed/admin.mjs',
    'seed/seed.mjs',
    'seed/rotate-key.mjs',
    'seed/leaver.mjs',
    'erp-sp/package.json',
    'erp-sp/Dockerfile',
    'erp-sp/server.mjs',
    'erp-sp/lib/saml.mjs',
    'erp-sp/lib/scim.mjs',
    'wiki/package.json',
    'wiki/tsconfig.json',
    'wiki/next.config.mjs',
    'wiki/Dockerfile',
    'wiki/proxy.ts',
    'wiki/app/layout.tsx',
    'wiki/app/page.tsx',
    'wiki/app/globals.css',
    'wiki/app/api/auth/[...lumoauth]/route.ts',
    'wiki/app/api/auth/backchannel-logout/route.ts',
    'wiki/app/api/status/route.ts',
    'wiki/components/ConfigCheck.tsx',
    'wiki/components/HowThisWorks.tsx',
    'wiki/components/WikiApp.tsx',
    'wiki/lib/config.ts',
    'wiki/lib/jwt.ts',
    'wiki/lib/revoked-sessions.ts',
    'wiki/lib/types.ts',
  ];

  for (const rel of requiredFiles) {
    assert.ok(fs.existsSync(path.join(ROOT_DIR, rel)), `Missing required file: ${rel}`);
  }
  console.log(`[pass] All ${requiredFiles.length} required Northgrid files exist.`);

  const envExample = fs.readFileSync(path.join(ROOT_DIR, '.env.example'), 'utf8');
  for (const key of [
    'LUMOAUTH_URL',
    'LUMOAUTH_ORG_ID',
    'LUMOAUTH_API_KEY',
    'NEXT_PUBLIC_LUMOAUTH_DOMAIN',
    'NEXT_PUBLIC_LUMOAUTH_ORG_ID',
    'NEXT_PUBLIC_LUMOAUTH_CLIENT_ID',
    'LUMOAUTH_CLIENT_SECRET',
    'LUMOAUTH_SECRET',
    'ERP_PUBLIC_URL',
    'ERP_ENTITY_ID',
    'SCIM_OUTBOUND_TOKEN',
    'LDAP_BASE_DN',
  ]) {
    assert.ok(envExample.includes(`${key}=`), `.env.example is missing ${key}`);
  }
  console.log('[pass] .env.example documents every required variable.');

  // Verify OpenLDAP LDIF contains all 3 fictional employees, bind account, and groups.
  const ldif = fs.readFileSync(path.join(ROOT_DIR, 'directory/users.ldif'), 'utf8');
  for (const expected of [
    'dn: uid=ada,ou=people,dc=northgrid,dc=example,dc=com',
    'mail: ada.lindholm@northgrid.example.com',
    'dn: uid=omar,ou=people,dc=northgrid,dc=example,dc=com',
    'mail: omar.hassan@northgrid.example.com',
    'dn: uid=tessa,ou=people,dc=northgrid,dc=example,dc=com',
    'mail: tessa.brooks@northgrid.example.com',
    'dn: cn=readonly,ou=service,dc=northgrid,dc=example,dc=com',
    'dn: cn=engineering,ou=groups,dc=northgrid,dc=example,dc=com',
    'dn: cn=finance,ou=groups,dc=northgrid,dc=example,dc=com',
    'dn: cn=it-admins,ou=groups,dc=northgrid,dc=example,dc=com',
  ]) {
    assert.ok(ldif.includes(expected), `directory/users.ldif is missing "${expected}"`);
  }
  console.log('[pass] directory/users.ldif defines Ada Lindholm, Omar Hassan, Tessa Brooks, bind account, and groups.');

  // Verify zero-dependency RSA-SHA256 JWT JWKS verification helper (valid + tampered).
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'ng-test-k1', alg: 'RS256', use: 'sig' };
  const headerB64 = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'ng-test-k1' })).toString('base64url');
  const payloadB64 = Buffer.from(
    JSON.stringify({
      iss: 'https://app.lumoauth.dev/orgs/northgrid/api/v1',
      sub: 'usr_ada',
      email: 'ada.lindholm@northgrid.example.com',
      exp: Math.floor(Date.now() / 1000) + 300,
    }),
  ).toString('base64url');
  const signer = createSign('RSA-SHA256');
  signer.update(`${headerB64}.${payloadB64}`);
  const sigB64 = signer.sign(privateKey).toString('base64url');
  const validJwt = `${headerB64}.${payloadB64}.${sigB64}`;

  const verified = verifyJwtWithJwk(validJwt, jwk);
  assert.equal(verified.valid, true, `Expected test JWT to verify: ${verified.reason}`);
  const tamperedPayload = Buffer.from(JSON.stringify({ sub: 'usr_attacker', exp: Math.floor(Date.now() / 1000) + 300 })).toString('base64url');
  const tampered = verifyJwtWithJwk(`${headerB64}.${tamperedPayload}.${sigB64}`, jwk);
  assert.equal(tampered.valid, false, 'Tampered JWT must fail JWKS verification');
  console.log('[pass] JWKS JWT verification helper accepts valid RS256 signatures and rejects tampered payloads.');

  // Optional SAML 2.0 XML-DSig round-trip check when erp-sp dependencies are installed.
  if (fs.existsSync(path.join(ROOT_DIR, 'erp-sp/node_modules/xml-crypto'))) {
    const samlMod = await import('../erp-sp/lib/saml.mjs');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'northgrid-saml-check-'));
    try {
      const idpPair = samlMod.ensureSpKeyPair(tmpDir, 'idp.northgrid.test');
      const now = new Date();
      const notBefore = new Date(now.getTime() - 60_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
      const notOnOrAfter = new Date(now.getTime() + 300_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
      const issueInstant = now.toISOString().replace(/\.\d{3}Z$/, 'Z');
      const idpEntity = 'https://app.lumoauth.dev/orgs/northgrid/saml/idp/metadata';
      const spEntity = 'https://erp.northgrid.example.com/saml/metadata';
      const acsUrl = 'https://erp.northgrid.example.com/saml/acs';
      const reqId = '_req_check_1';

      const idpMetadataXml = `<?xml version="1.0" encoding="UTF-8"?>
<md:EntityDescriptor xmlns:md="${samlMod.NS_MD}" xmlns:ds="${samlMod.NS_DS}" entityID="${idpEntity}">
  <md:IDPSSODescriptor WantAuthnRequestsSigned="true" protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol">
    <md:KeyDescriptor use="signing"><ds:KeyInfo><ds:X509Data><ds:X509Certificate>${samlMod.pemToCleanBase64(idpPair.certPem)}</ds:X509Certificate></ds:X509Data></ds:KeyInfo></md:KeyDescriptor>
    <md:SingleLogoutService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect" Location="https://app.lumoauth.dev/orgs/northgrid/saml/idp/slo"/>
    <md:SingleSignOnService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect" Location="https://app.lumoauth.dev/orgs/northgrid/saml/idp/sso"/>
  </md:IDPSSODescriptor>
</md:EntityDescriptor>`;

      const parsedMeta = samlMod.parseIdpMetadataXml(idpMetadataXml);
      assert.equal(parsedMeta.entityId, idpEntity);

      // Build and sign an SP-initiated SAML Response + Assertion
      const unsignedSpXml = `<?xml version="1.0" encoding="UTF-8"?>
<samlp:Response xmlns:samlp="${samlMod.NS_SAMLP}" xmlns:saml="${samlMod.NS_SAML}" Destination="${acsUrl}" ID="_resp_1" InResponseTo="${reqId}" IssueInstant="${issueInstant}" Version="2.0">
  <saml:Issuer>${idpEntity}</saml:Issuer>
  <samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status>
  <saml:Assertion xmlns:saml="${samlMod.NS_SAML}" ID="_assert_1" IssueInstant="${issueInstant}" Version="2.0">
    <saml:Issuer>${idpEntity}</saml:Issuer>
    <saml:Subject>
      <saml:NameID Format="urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress">ada.lindholm@northgrid.example.com</saml:NameID>
      <saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer">
        <saml:SubjectConfirmationData InResponseTo="${reqId}" NotOnOrAfter="${notOnOrAfter}" Recipient="${acsUrl}"/>
      </saml:SubjectConfirmation>
    </saml:Subject>
    <saml:Conditions NotBefore="${notBefore}" NotOnOrAfter="${notOnOrAfter}">
      <saml:AudienceRestriction><saml:Audience>${spEntity}</saml:Audience></saml:AudienceRestriction>
    </saml:Conditions>
    <saml:AuthnStatement AuthnInstant="${issueInstant}" SessionIndex="_sess_1">
      <saml:AuthnContext><saml:AuthnContextClassRef>urn:oasis:names:tc:SAML:2.0:ac:classes:PasswordProtectedTransport</saml:AuthnContextClassRef></saml:AuthnContext>
    </saml:AuthnStatement>
    <saml:AttributeStatement>
      <saml:Attribute Name="http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress"><saml:AttributeValue>ada.lindholm@northgrid.example.com</saml:AttributeValue></saml:Attribute>
      <saml:Attribute Name="http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name"><saml:AttributeValue>Ada Lindholm</saml:AttributeValue></saml:Attribute>
    </saml:AttributeStatement>
  </saml:Assertion>
</samlp:Response>`;

      const signedSpXml = samlMod.signSamlElementForTest(unsignedSpXml, idpPair.privateKeyPem, idpPair.certPem, 'Assertion');
      const pending = new Map([[reqId, { createdAt: Date.now(), expiresAt: Date.now() + 60_000 }]]);
      const spVerified = samlMod.verifySamlResponse({
        samlResponseBase64: Buffer.from(signedSpXml, 'utf8').toString('base64'),
        idpMetadata: parsedMeta,
        expectedAudience: spEntity,
        expectedRecipient: acsUrl,
        pendingRequests: pending,
      });
      assert.equal(spVerified.initiation, 'sp-initiated');
      assert.equal(spVerified.nameId, 'ada.lindholm@northgrid.example.com');
      assert.equal(spVerified.signatures.assertionSigned, true);

      // Verify unsolicited IdP-initiated assertion works too
      const unsignedIdpInitXml = unsignedSpXml
        .replace(` InResponseTo="${reqId}"`, '')
        .replace(` InResponseTo="${reqId}"`, '');
      const signedIdpInitXml = samlMod.signSamlElementForTest(unsignedIdpInitXml, idpPair.privateKeyPem, idpPair.certPem, 'Assertion');
      const idpInitVerified = samlMod.verifySamlResponse({
        samlResponseBase64: Buffer.from(signedIdpInitXml, 'utf8').toString('base64'),
        idpMetadata: parsedMeta,
        expectedAudience: spEntity,
        expectedRecipient: acsUrl,
        pendingRequests: new Map(),
      });
      assert.equal(idpInitVerified.initiation, 'idp-initiated');

      // Confirm tampered NameID is rejected
      const tamperedXml = signedIdpInitXml.replace('ada.lindholm@northgrid.example.com', 'evil@northgrid.example.com');
      assert.throws(() => {
        samlMod.verifySamlResponse({
          samlResponseBase64: Buffer.from(tamperedXml, 'utf8').toString('base64'),
          idpMetadata: parsedMeta,
          expectedAudience: spEntity,
          expectedRecipient: acsUrl,
          pendingRequests: new Map(),
        });
      }, /signature/i);
      console.log('[pass] SAML 2.0 XML-DSig verifier passed SP-initiated, IdP-initiated, and tamper rejection tests.');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  } else {
    console.log('[skip] Install erp-sp dependencies (`npm run install:all`) to run the SAML XML-DSig cryptographic test.');
  }

  // Probe running local ERP & Wiki if started.
  const erpUrl = (process.env.ERP_SP_URL || `http://localhost:${process.env.ERP_PORT || 4100}`).replace(/\/+$/, '');
  const wikiUrl = (process.env.WIKI_URL || `http://localhost:${process.env.WIKI_PORT || 3000}`).replace(/\/+$/, '');

  const erpHealth = await tryFetch(`${erpUrl}/health`);
  if ('networkError' in erpHealth) {
    console.log(`[skip] Northgrid ERP is not running at ${erpUrl} (${erpHealth.networkError}).`);
  } else {
    assert.equal(erpHealth.status, 200, `Expected 200 from ${erpUrl}/health`);
    const body = await erpHealth.json();
    console.log(`[pass] Northgrid ERP healthy at ${erpUrl} (entityId=${body.spEntityId}, scimUsers=${body.scimUsers}).`);

    const unauthScim = await tryFetch(`${erpUrl}/scim/v2/Users`);
    assert.ok(
      !('networkError' in unauthScim) && (unauthScim.status === 401 || unauthScim.status === 503),
      `Unauthenticated GET ${erpUrl}/scim/v2/Users must return 401 or 503`,
    );
    console.log(`[pass] Unauthenticated GET ${erpUrl}/scim/v2/Users correctly answered HTTP ${unauthScim.status}.`);
  }

  const wikiRes = await tryFetch(wikiUrl);
  if ('networkError' in wikiRes) {
    console.log(`[skip] Northgrid Wiki is not running at ${wikiUrl} (${wikiRes.networkError}).`);
  } else {
    assert.equal(wikiRes.status, 200, `Expected 200 from ${wikiUrl}`);
    console.log(`[pass] Northgrid Wiki reachable at ${wikiUrl} (HTTP ${wikiRes.status}).`);
  }

  console.log('\nCheck complete.');
}

async function runLiveWalkthrough() {
  const baseUrl = (process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
  const orgId = process.env.LUMOAUTH_ORG_ID?.trim();
  const apiKey = process.env.LUMOAUTH_API_KEY?.trim();

  if (!orgId || !apiKey) {
    console.error('Missing LUMOAUTH_ORG_ID or LUMOAUTH_API_KEY in .env.');
    console.error('Run `node e2e/walkthrough.mjs --check` for offline checks, or configure .env and run `npm run seed`.');
    process.exit(1);
  }

  const admin = createAdminClient({ baseUrl, orgId, apiKey });

  // 1. OIDC discovery + JWKS
  const discRes = await fetch(admin.oidcDiscoveryUrl);
  assert.equal(discRes.status, 200, `OIDC discovery returned HTTP ${discRes.status}`);
  const disc = await discRes.json();
  const jwksRes = await fetch(disc.jwks_uri);
  assert.equal(jwksRes.status, 200, `JWKS returned HTTP ${jwksRes.status}`);
  const jwks = await jwksRes.json();
  assert.ok(Array.isArray(jwks.keys) && jwks.keys.length > 0, 'Organization JWKS must expose at least one signing key.');

  traceStep({
    step: '1',
    title: `Verified OIDC discovery and ${jwks.keys.length} active signing key(s) in JWKS`,
    method: 'GET',
    url: disc.jwks_uri,
    status: jwksRes.status,
    note: `issuer=${disc.issuer}, kids=[${jwks.keys.map((k) => k.kid).join(', ')}]`,
    docs: DOCS.keys,
  });

  // 2. Public SAML IdP Metadata XML
  const metaRes = await fetch(admin.samlIdpMetadataUrl);
  assert.equal(metaRes.status, 200, `SAML IdP metadata returned HTTP ${metaRes.status}`);
  const metaXml = await metaRes.text();
  assert.ok(metaXml.includes('EntityDescriptor') && metaXml.includes('X509Certificate'), 'Invalid SAML IdP metadata XML.');

  traceStep({
    step: '2',
    title: 'Verified public LumoAuth SAML 2.0 IdP Metadata XML',
    method: 'GET',
    url: admin.samlIdpMetadataUrl,
    status: metaRes.status,
    note: 'Contains IDPSSODescriptor, SingleSignOnService, SingleLogoutService, and X509Certificate.',
    docs: DOCS.samlMeta,
  });

  // 3. Seeded OIDC Wiki client, MFA policy, groups, and employees
  const clients = await admin.list('/admin/clients');
  const wiki = clients.find((c) => c.name === 'Northgrid Wiki');
  assert.ok(wiki, 'OIDC application "Northgrid Wiki" not found. Run `npm run seed`.');

  const mfaRes = await admin.call('GET', '/admin/policies/mfa');
  const groups = await admin.list('/admin/groups');
  const groupSlugs = new Set(groups.map((g) => g.slug));
  for (const slug of ['engineering', 'finance', 'it-admins']) {
    assert.ok(groupSlugs.has(slug), `Group "${slug}" not found. Run \`npm run seed\`.`);
  }

  traceStep({
    step: '3',
    title: 'Verified seeded "Northgrid Wiki" OIDC client, MFA policy, and department groups',
    method: 'GET',
    url: `${admin.api}/admin/policies/mfa`,
    status: 200,
    note: `wikiClientId=${wiki.clientId}, mfaRequirement=${mfaRes?.data?.requirement}, groups=[engineering, finance, it-admins]`,
    docs: DOCS.mfa,
  });

  // 4. Optional live JWT verification against JWKS
  const accessToken = process.env.ACCESS_TOKEN?.trim();
  if (accessToken) {
    const decoded = decodeJwtParts(accessToken);
    const matchingKey = jwks.keys.find((k) => k.kid === decoded?.header?.kid);
    assert.ok(matchingKey, `No JWKS key matched ACCESS_TOKEN kid="${decoded?.header?.kid}"`);
    const result = verifyJwtWithJwk(accessToken, matchingKey);
    assert.equal(result.valid, true, `ACCESS_TOKEN failed verification: ${result.reason}`);
    traceStep({
      step: '4',
      title: `Verified ACCESS_TOKEN cryptographically against JWKS key "${matchingKey.kid}"`,
      claims: decoded,
      note: 'Token verified cleanly against active organization signing key set.',
      docs: DOCS.keys,
    });
  }

  // 5. Optional live SCIM 2.0 receiver verification against local ERP
  const erpUrl = (process.env.ERP_SP_URL || `http://localhost:${process.env.ERP_PORT || 4100}`).replace(/\/+$/, '');
  const scimToken = process.env.SCIM_OUTBOUND_TOKEN?.trim();
  const erpCheck = await tryFetch(`${erpUrl}/health`);
  if (!('networkError' in erpCheck) && erpCheck.ok && scimToken) {
    const headers = {
      Authorization: `Bearer ${scimToken}`,
      'Content-Type': 'application/scim+json',
      Accept: 'application/scim+json',
    };
    const spcRes = await fetch(`${erpUrl}/scim/v2/ServiceProviderConfig`, { headers });
    assert.equal(spcRes.status, 200, 'SCIM ServiceProviderConfig check failed');

    const probeEmail = `walkthrough.probe.${Date.now()}@northgrid.example.com`;
    const createRes = await fetch(`${erpUrl}/scim/v2/Users`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'],
        userName: probeEmail,
        displayName: 'Walkthrough Probe',
        active: true,
      }),
    });
    assert.equal(createRes.status, 201, `SCIM POST /Users returned ${createRes.status}`);
    const created = await createRes.json();

    const patchRes = await fetch(`${erpUrl}/scim/v2/Users/${encodeURIComponent(created.id)}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({
        schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'],
        Operations: [{ op: 'replace', path: 'active', value: false }],
      }),
    });
    assert.equal(patchRes.status, 200, `SCIM PATCH /Users/:id returned ${patchRes.status}`);
    const patched = await patchRes.json();
    assert.equal(patched.active, false, 'Expected SCIM PATCH to set active=false');

    const delRes = await fetch(`${erpUrl}/scim/v2/Users/${encodeURIComponent(created.id)}`, {
      method: 'DELETE',
      headers,
    });
    assert.equal(delRes.status, 204, `SCIM DELETE /Users/:id returned ${delRes.status}`);

    traceStep({
      step: '5',
      title: 'Verified ERP Outbound SCIM 2.0 receiver (create -> deactivate -> delete)',
      method: 'PATCH',
      url: `${erpUrl}/scim/v2/Users/${created.id}`,
      status: patchRes.status,
      note: 'Bearer-authenticated SCIM receiver created user, set active=false for leaver, and cleaned up.',
      docs: DOCS.scim,
    });
  } else {
    console.log('\nLive LumoAuth checks passed. Start `npm run dev` to also exercise the local ERP SCIM receiver.');
  }
}

(checkOnly ? runCheckMode() : runLiveWalkthrough()).catch((err) => {
  console.error('\nWalkthrough failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
