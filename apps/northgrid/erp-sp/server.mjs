// Northgrid ERP — Lightweight SAML 2.0 Service Provider + Outbound SCIM 2.0 Receiver.
//
// Demonstrates:
//   - SP-initiated SAML 2.0 SSO (signed AuthnRequest via HTTP-Redirect)
//   - Handling unsolicited IdP-initiated SAML assertions (when InResponseTo is absent)
//   - Verifying XML-DSig RSA-SHA256 signatures against LumoAuth IdP Metadata XML
//   - SAML Single Logout (signed LogoutRequest + verified LogoutResponse)
//   - Outbound SCIM 2.0 receiver (`/scim/v2/Users`, `/scim/v2/Groups`) that marks
//     deactivated leavers immediately and ends their active ERP sessions.

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import {
  buildSignedAuthnRequestUrl,
  buildSignedLogoutRequestUrl,
  buildSignedLogoutResponseUrl,
  buildSpMetadataXml,
  ensureSpKeyPair,
  parseIdpMetadataXml,
  verifyLogoutMessage,
  verifySamlResponse,
} from './lib/saml.mjs';
import { createScimReceiver } from './lib/scim.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Load root `.env` when running outside Docker without external dependencies.
function loadRootEnv() {
  const envPath = path.resolve(__dirname, '..', '.env');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = value;
  }
}

loadRootEnv();

const PORT = Number(process.env.PORT || process.env.ERP_PORT || 4100);
const LUMOAUTH_URL = (process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
const LUMOAUTH_ORG_ID = (process.env.LUMOAUTH_ORG_ID || '').trim();
const ERP_SP_URL = (process.env.ERP_SP_URL || `http://localhost:${PORT}`).replace(/\/+$/, '');
const ERP_PUBLIC_URL = (process.env.ERP_PUBLIC_URL || '').trim().replace(/\/+$/, '');
const PUBLIC_BASE = ERP_PUBLIC_URL || ERP_SP_URL;
const ERP_ENTITY_ID = (process.env.ERP_ENTITY_ID || `${PUBLIC_BASE}/saml/metadata`).trim();
const ERP_ACS_URL = `${PUBLIC_BASE}/saml/acs`;
const ERP_SLO_URL = `${PUBLIC_BASE}/saml/slo`;
const WIKI_URL = (process.env.WIKI_URL || 'http://localhost:3000').replace(/\/+$/, '');
const SESSION_SECRET = process.env.ERP_SESSION_SECRET || randomBytes(32).toString('hex');
const COOKIE_NAME = 'northgrid_erp_sid';

const IDP_METADATA_URL = LUMOAUTH_ORG_ID
  ? `${LUMOAUTH_URL}/orgs/${encodeURIComponent(LUMOAUTH_ORG_ID)}/saml/idp/metadata`
  : '';
const PORTAL_URL = LUMOAUTH_ORG_ID
  ? `${LUMOAUTH_URL}/orgs/${encodeURIComponent(LUMOAUTH_ORG_ID)}/portal`
  : `${LUMOAUTH_URL}/orgs/<org>/portal`;

const spKeys = ensureSpKeyPair(path.join(__dirname, 'certs'));

// In-memory state for this demo SP.
const pendingRequests = new Map();
const sessions = new Map();
const flowSteps = [];
let cachedIdpMetadata = null;
let lastMetadataError = null;
let lastNotice = null;

function recordStep(step) {
  const index = flowSteps.findIndex((s) => s.id === step.id);
  const stamped = { ...step, at: new Date().toISOString() };
  if (index >= 0) flowSteps[index] = stamped;
  else flowSteps.push(stamped);
  if (flowSteps.length > 25) flowSteps.shift();
}

async function loadIdpMetadata(force = false) {
  if (!IDP_METADATA_URL) {
    lastMetadataError = 'LUMOAUTH_ORG_ID is not set in .env.';
    return null;
  }
  if (cachedIdpMetadata && !force) return cachedIdpMetadata;

  try {
    const res = await fetch(IDP_METADATA_URL, { headers: { Accept: 'application/xml' } });
    const xml = await res.text();
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} fetching IdP metadata`);
    }
    cachedIdpMetadata = parseIdpMetadataXml(xml);
    lastMetadataError = null;
    recordStep({
      id: 'idp-metadata',
      title: 'Fetched LumoAuth SAML 2.0 IdP metadata XML and signing certificate',
      state: 'done',
      request: { method: 'GET', url: IDP_METADATA_URL },
      status: res.status,
      note: `Entity ID ${cachedIdpMetadata.entityId} · Cert SHA-256 ${cachedIdpMetadata.certificates[0].sha256.slice(0, 23)}…`,
      docsHref: 'https://docs.lumoauth.dev/saml/metadata',
    });
    return cachedIdpMetadata;
  } catch (err) {
    lastMetadataError = err instanceof Error ? err.message : String(err);
    recordStep({
      id: 'idp-metadata',
      title: 'Failed to load LumoAuth IdP metadata XML',
      state: 'failed',
      request: { method: 'GET', url: IDP_METADATA_URL },
      error: lastMetadataError,
      docsHref: 'https://docs.lumoauth.dev/saml/metadata',
    });
    return null;
  }
}

function signCookieValue(sid) {
  const mac = createHmac('sha256', SESSION_SECRET).update(sid).digest('base64url');
  return `${sid}.${mac}`;
}

function readSignedCookie(req) {
  const raw = req.get('cookie') || '';
  const hit = raw.split(';').map((c) => c.trim()).find((c) => c.startsWith(`${COOKIE_NAME}=`));
  if (!hit) return null;
  const val = hit.slice(COOKIE_NAME.length + 1);
  const dot = val.lastIndexOf('.');
  if (dot <= 0) return null;
  const sid = val.slice(0, dot);
  const sig = val.slice(dot + 1);
  const expected = createHmac('sha256', SESSION_SECRET).update(sid).digest('base64url');
  if (sig.length !== expected.length) return null;
  if (!timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  return sid;
}

function setSessionCookie(res, sid, secure) {
  const parts = [`${COOKIE_NAME}=${signCookieValue(sid)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=28800'];
  if (secure) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

function revokeSessionsForIdentity(identity, reason) {
  const target = (identity || '').toLowerCase();
  let removed = 0;
  for (const [sid, data] of sessions.entries()) {
    const matchEmail = (data.assertion?.email || '').toLowerCase() === target;
    const matchNameId = (data.assertion?.nameId || '').toLowerCase() === target;
    if (matchEmail || matchNameId) {
      sessions.delete(sid);
      removed++;
    }
  }
  if (removed > 0) {
    lastNotice = `Ended ${removed} active ERP session(s) for ${identity} (${reason}).`;
  }
}

const scim = createScimReceiver({
  getExpectedToken: () => (process.env.SCIM_OUTBOUND_TOKEN || '').trim(),
  onUserDeactivated: (userName, reason) => revokeSessionsForIdentity(userName, reason),
  recordStep,
});

const app = express();
app.disable('x-powered-by');

// Mount Outbound SCIM 2.0 receiver at /scim/v2
app.use('/scim/v2', scim.router);

// ── Health & JSON state API ───────────────────────────────────────────────
app.get('/health', (_req, res) => {
  const snap = scim.snapshot();
  res.json({
    ok: true,
    service: 'northgrid-erp-sp',
    configured: Boolean(LUMOAUTH_ORG_ID),
    idpMetadataLoaded: Boolean(cachedIdpMetadata),
    spEntityId: ERP_ENTITY_ID,
    acsUrl: ERP_ACS_URL,
    sloUrl: ERP_SLO_URL,
    scimUsers: snap.users.length,
    scimGroups: snap.groups.length,
  });
});

app.get('/api/state', async (req, res) => {
  if (!cachedIdpMetadata && LUMOAUTH_ORG_ID) await loadIdpMetadata(false);
  const sid = readSignedCookie(req);
  const session = sid ? sessions.get(sid) ?? null : null;
  res.json({
    configured: Boolean(LUMOAUTH_ORG_ID),
    orgId: LUMOAUTH_ORG_ID || null,
    sp: {
      entityId: ERP_ENTITY_ID,
      acsUrl: ERP_ACS_URL,
      sloUrl: ERP_SLO_URL,
      certSha256: spKeys.cert.sha256,
      publicHttpsReady: PUBLIC_BASE.startsWith('https://') && !PUBLIC_BASE.includes('localhost'),
    },
    idp: cachedIdpMetadata
      ? {
          entityId: cachedIdpMetadata.entityId,
          ssoRedirectUrl: cachedIdpMetadata.ssoRedirectUrl,
          sloRedirectUrl: cachedIdpMetadata.sloRedirectUrl,
          wantAuthnRequestsSigned: cachedIdpMetadata.wantAuthnRequestsSigned,
          certSha256: cachedIdpMetadata.certificates[0]?.sha256,
          certValidTo: cachedIdpMetadata.certificates[0]?.validTo,
          fetchedAt: cachedIdpMetadata.fetchedAt,
        }
      : null,
    metadataError: lastMetadataError,
    session,
    scim: scim.snapshot(),
    steps: flowSteps,
    notice: lastNotice,
  });
});

app.post('/api/metadata/refresh', async (_req, res) => {
  const meta = await loadIdpMetadata(true);
  if (!meta) return res.status(502).json({ error: lastMetadataError || 'Metadata fetch failed' });
  return res.json({ ok: true, entityId: meta.entityId, certSha256: meta.certificates[0].sha256 });
});

// ── SAML 2.0 SP endpoints ─────────────────────────────────────────────────
app.get('/saml/metadata', (_req, res) => {
  const xml = buildSpMetadataXml({
    entityId: ERP_ENTITY_ID,
    acsUrl: ERP_ACS_URL,
    sloUrl: ERP_SLO_URL,
    certPem: spKeys.certPem,
  });
  res.type('application/samlmetadata+xml').send(xml);
});

app.get('/saml/cert.pem', (_req, res) => {
  res.type('application/x-pem-file').send(spKeys.certPem);
});

// SP-initiated SAML 2.0 SSO
app.get('/saml/login', async (req, res) => {
  const meta = await loadIdpMetadata(false);
  if (!meta?.ssoRedirectUrl) {
    return res.status(503).send(
      `<h1>Northgrid ERP is not connected to LumoAuth yet</h1><p>${escapeHtml(lastMetadataError || 'Set LUMOAUTH_ORG_ID in .env.')}</p><p><a href="/">Back to ERP</a></p>`,
    );
  }

  const forceAuthn = req.query.force === '1';
  const relayState = typeof req.query.return_to === 'string' && req.query.return_to.startsWith('/')
    ? req.query.return_to.slice(0, 80)
    : '/';

  const { requestId, redirectUrl } = buildSignedAuthnRequestUrl({
    idpSsoUrl: meta.ssoRedirectUrl,
    spEntityId: ERP_ENTITY_ID,
    acsUrl: ERP_ACS_URL,
    relayState,
    forceAuthn,
    privateKeyPem: spKeys.privateKeyPem,
  });

  pendingRequests.set(requestId, { createdAt: Date.now(), expiresAt: Date.now() + 5 * 60 * 1000 });
  recordStep({
    id: 'saml-authn-request',
    title: forceAuthn
      ? 'Sent signed SAML AuthnRequest (ForceAuthn) to LumoAuth'
      : 'Sent signed SAML 2.0 AuthnRequest (SP-initiated) to LumoAuth',
    state: 'done',
    request: { method: 'GET', url: meta.ssoRedirectUrl },
    status: 302,
    note: `Request ID ${requestId} · Signed with SP RSA-2048 key (RSA-SHA256 HTTP-Redirect binding).`,
    docsHref: 'https://docs.lumoauth.dev/saml/idp',
  });

  return res.redirect(302, redirectUrl);
});

// Assertion Consumer Service (ACS) — handles both SP-initiated and unsolicited IdP-initiated assertions
app.post('/saml/acs', express.urlencoded({ extended: false, limit: '256kb' }), async (req, res) => {
  const samlResponse = req.body?.SAMLResponse;
  if (!samlResponse) {
    return res.status(400).send('Missing SAMLResponse parameter.');
  }

  let meta = await loadIdpMetadata(false);
  if (!meta) {
    return res.status(503).send(`Cannot verify SAML Response without IdP metadata: ${escapeHtml(lastMetadataError || 'unknown error')}`);
  }

  let verified;
  try {
    verified = verifySamlResponse({
      samlResponseBase64: samlResponse,
      idpMetadata: meta,
      expectedAudience: ERP_ENTITY_ID,
      expectedRecipient: ERP_ACS_URL,
      pendingRequests,
    });
  } catch (firstErr) {
    // If LumoAuth recently auto-replaced its SAML certificate, refresh metadata once and retry.
    meta = await loadIdpMetadata(true);
    if (!meta) {
      recordStep({
        id: 'saml-acs',
        title: 'Rejected SAML Response at ACS',
        state: 'failed',
        request: { method: 'POST', url: '/saml/acs' },
        status: 400,
        error: firstErr instanceof Error ? firstErr.message : String(firstErr),
        docsHref: 'https://docs.lumoauth.dev/saml/idp',
      });
      return res.status(400).send(`<h1>SAML Assertion Rejected</h1><p>${escapeHtml(firstErr.message)}</p><p><a href="/">Back to ERP</a></p>`);
    }
    try {
      verified = verifySamlResponse({
        samlResponseBase64: samlResponse,
        idpMetadata: meta,
        expectedAudience: ERP_ENTITY_ID,
        expectedRecipient: ERP_ACS_URL,
        pendingRequests,
      });
    } catch (retryErr) {
      recordStep({
        id: 'saml-acs',
        title: 'Rejected SAML Response at ACS',
        state: 'failed',
        request: { method: 'POST', url: '/saml/acs' },
        status: 400,
        error: retryErr instanceof Error ? retryErr.message : String(retryErr),
        docsHref: 'https://docs.lumoauth.dev/saml/idp',
      });
      return res.status(400).send(`<h1>SAML Assertion Rejected</h1><p>${escapeHtml(retryErr.message)}</p><p><a href="/">Back to ERP</a></p>`);
    }
  }

  // Block ERP sign-in if Outbound SCIM already marked this employee as deactivated.
  if (scim.isDeactivatedEmail(verified.email || verified.nameId)) {
    recordStep({
      id: 'saml-acs',
      title: `Refused ERP session for deactivated leaver "${verified.email || verified.nameId}"`,
      state: 'failed',
      request: { method: 'POST', url: '/saml/acs' },
      status: 403,
      error: 'Employee was deactivated via Outbound SCIM (active=false).',
      docsHref: 'https://docs.lumoauth.dev/integrations/scim-presets',
    });
    return res.status(403).send(
      `<h1>ERP Access Disabled</h1><p>${escapeHtml(verified.email || verified.nameId)} was deactivated via Outbound SCIM.</p><p><a href="/">Back to ERP</a></p>`,
    );
  }

  const sid = randomBytes(24).toString('base64url');
  sessions.set(sid, {
    createdAt: new Date().toISOString(),
    assertion: verified,
  });
  lastNotice = `Signed in via ${verified.initiation} SAML 2.0 assertion for ${verified.displayName} (${verified.nameId}).`;

  recordStep({
    id: 'saml-acs',
    title: `Verified signed SAML 2.0 assertion (${verified.initiation}) for ${verified.nameId}`,
    state: 'done',
    request: { method: 'POST', url: '/saml/acs' },
    status: 200,
    note: `RSA-SHA256 verified against IdP cert ${verified.signatures.certificateSha256.slice(0, 23)}… · ${verified.attributes.length} attributes decoded.`,
    docsHref: 'https://docs.lumoauth.dev/saml/idp',
  });

  const secure = req.secure || req.get('x-forwarded-proto') === 'https';
  setSessionCookie(res, sid, secure);
  const relayState = typeof req.body?.RelayState === 'string' && req.body.RelayState.startsWith('/')
    ? req.body.RelayState
    : '/';
  return res.redirect(302, relayState);
});

// SP-initiated SAML Single Logout
async function handleLocalLogout(req, res) {
  const sid = readSignedCookie(req);
  const session = sid ? sessions.get(sid) : null;
  if (sid) sessions.delete(sid);
  clearSessionCookie(res);

  const meta = await loadIdpMetadata(false);
  if (!session?.assertion?.nameId || !meta?.sloRedirectUrl) {
    lastNotice = 'Cleared local ERP session.';
    return res.redirect(302, '/');
  }

  const { requestId, redirectUrl } = buildSignedLogoutRequestUrl({
    idpSloUrl: meta.sloRedirectUrl,
    spEntityId: ERP_ENTITY_ID,
    nameId: session.assertion.nameId,
    nameIdFormat: session.assertion.nameIdFormat,
    sessionIndex: session.assertion.sessionIndex,
    relayState: '/?slo=done',
    privateKeyPem: spKeys.privateKeyPem,
  });

  recordStep({
    id: 'saml-slo-request',
    title: `Sent signed SAML LogoutRequest for ${session.assertion.nameId}`,
    state: 'done',
    request: { method: 'GET', url: meta.sloRedirectUrl },
    status: 302,
    note: `Request ID ${requestId}. LumoAuth ends the IdP session and notifies other applications.`,
    docsHref: 'https://docs.lumoauth.dev/saml/idp#single-logout',
  });

  return res.redirect(302, redirectUrl);
}

app.get('/saml/logout', handleLocalLogout);
app.post('/saml/logout', handleLocalLogout);

// SAML Single Logout Service — receives LogoutResponse (SP-initiated) or LogoutRequest (IdP-initiated)
async function handleSloEndpoint(req, res) {
  const isPost = req.method === 'POST';
  const samlResponse = isPost ? req.body?.SAMLResponse : req.query.SAMLResponse;
  const samlRequest = isPost ? req.body?.SAMLRequest : req.query.SAMLRequest;
  const relayState = (isPost ? req.body?.RelayState : req.query.RelayState) || '/';
  const rawQuery = req.originalUrl.includes('?') ? req.originalUrl.split('?')[1] : '';

  const meta = await loadIdpMetadata(false);
  if (!meta) {
    clearSessionCookie(res);
    return res.redirect(302, '/');
  }

  try {
    if (samlResponse) {
      const result = verifyLogoutMessage({
        samlValue: String(samlResponse),
        paramName: 'SAMLResponse',
        deflated: !isPost,
        rawQueryString: rawQuery,
        idpMetadata: meta,
      });
      clearSessionCookie(res);
      lastNotice = 'SAML Single Logout completed: LumoAuth confirmed session termination with a signed LogoutResponse.';
      recordStep({
        id: 'saml-slo-response',
        title: 'Verified signed SAML LogoutResponse from LumoAuth',
        state: 'done',
        request: { method: req.method, url: '/saml/slo' },
        status: 200,
        note: `InResponseTo=${result.inResponseTo}, Status=${result.statusCode}.`,
        docsHref: 'https://docs.lumoauth.dev/saml/idp#single-logout',
      });
      return res.redirect(302, relayState.startsWith('/') ? relayState : '/');
    }

    if (samlRequest) {
      const logoutReq = verifyLogoutMessage({
        samlValue: String(samlRequest),
        paramName: 'SAMLRequest',
        deflated: !isPost,
        rawQueryString: rawQuery,
        idpMetadata: meta,
      });
      revokeSessionsForIdentity(logoutReq.nameId, 'IdP SAML Single Logout');
      clearSessionCookie(res);
      recordStep({
        id: 'saml-slo-idp',
        title: `Processed incoming SAML LogoutRequest for ${logoutReq.nameId}`,
        state: 'done',
        request: { method: req.method, url: '/saml/slo' },
        status: 302,
        note: 'Verified IdP signature, cleared matching local ERP sessions, and returned a signed LogoutResponse.',
        docsHref: 'https://docs.lumoauth.dev/saml/idp#single-logout',
      });
      const responseUrl = buildSignedLogoutResponseUrl({
        idpSloUrl: meta.sloRedirectUrl,
        spEntityId: ERP_ENTITY_ID,
        inResponseTo: logoutReq.id,
        relayState: String(relayState),
        privateKeyPem: spKeys.privateKeyPem,
      });
      return res.redirect(302, responseUrl);
    }
  } catch (err) {
    recordStep({
      id: 'saml-slo-error',
      title: 'Rejected invalid SAML Single Logout message',
      state: 'failed',
      request: { method: req.method, url: '/saml/slo' },
      status: 400,
      error: err instanceof Error ? err.message : String(err),
      docsHref: 'https://docs.lumoauth.dev/saml/idp#single-logout',
    });
    return res.status(400).send(`Invalid SAML SLO message: ${escapeHtml(err.message)}`);
  }

  return res.redirect(302, '/');
}

app.get('/saml/slo', handleSloEndpoint);
app.post('/saml/slo', express.urlencoded({ extended: false }), handleSloEndpoint);

// ── Web UI ────────────────────────────────────────────────────────────────
function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

app.get('/', async (req, res) => {
  if (!cachedIdpMetadata && LUMOAUTH_ORG_ID) await loadIdpMetadata(false);
  const sid = readSignedCookie(req);
  const session = sid ? sessions.get(sid) ?? null : null;
  const assertion = session?.assertion ?? null;
  const scimSnap = scim.snapshot();
  const publicReady = PUBLIC_BASE.startsWith('https://') && !PUBLIC_BASE.includes('localhost');

  const missingVars = [];
  if (!LUMOAUTH_ORG_ID) {
    missingVars.push({
      name: 'LUMOAUTH_ORG_ID',
      reason: 'Organization slug used to fetch LumoAuth SAML IdP metadata XML.',
      href: `${LUMOAUTH_URL}/orgs/<org>/portal/applications/saml/create`,
      label: 'Create SAML app in Portal',
    });
  }
  if (!process.env.SCIM_OUTBOUND_TOKEN) {
    missingVars.push({
      name: 'SCIM_OUTBOUND_TOKEN',
      reason: 'Bearer token verified on incoming Outbound SCIM calls to /scim/v2/*. Run `npm run seed` to generate one.',
      href: `${PORTAL_URL}/integrations`,
      label: 'Open SCIM Integrations',
    });
  }

  res.type('text/html; charset=utf-8').send(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Northgrid ERP — SAML 2.0 Service Provider &amp; SCIM Receiver</title>
  <style>
    :root { --bg:#f6f7f9; --card:#fff; --ink:#111827; --muted:#526071; --border:#dde3ea; --accent:#0f5cc0; --ok:#0f766e; --err:#b91c1c; --warn:#b45309; }
    * { box-sizing:border-box; }
    body { margin:0; font:14px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif; background:var(--bg); color:var(--ink); }
    header.top { background:#0f172a; color:#fff; padding:16px 24px; display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:12px; }
    header.top h1 { margin:0; font-size:18px; }
    header.top .sub { color:#94a3b8; font-size:13px; }
    .nav-actions { display:flex; gap:10px; flex-wrap:wrap; }
    .btn { display:inline-flex; align-items:center; gap:6px; padding:8px 14px; border-radius:8px; text-decoration:none; font-weight:600; font-size:13px; border:1px solid transparent; cursor:pointer; }
    .btn-primary { background:var(--accent); color:#fff; }
    .btn-secondary { background:#fff; color:var(--ink); border-color:var(--border); }
    .btn-danger { background:#991b1b; color:#fff; }
    .layout { max-width:1280px; margin:24px auto; padding:0 20px 40px; display:grid; grid-template-columns:minmax(0,1fr) 400px; gap:20px; align-items:start; }
    @media (max-width:980px) { .layout { grid-template-columns:1fr; } }
    .card { background:var(--card); border:1px solid var(--border); border-radius:12px; padding:18px 20px; margin-bottom:18px; }
    .card h2 { margin:0 0 10px; font-size:16px; }
    .muted { color:var(--muted); }
    .mono { font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace; font-size:12px; word-break:break-all; }
    .pill { display:inline-block; padding:2px 8px; border-radius:999px; font-size:12px; font-weight:600; background:#e2e8f0; color:#1e293b; }
    .pill.ok { background:#d1fae5; color:#065f46; }
    .pill.err { background:#fee2e2; color:#991b1b; }
    .pill.warn { background:#fef3c7; color:#92400e; }
    .banner { padding:12px 14px; border-radius:10px; margin-bottom:16px; border:1px solid var(--border); background:#eff6ff; color:#1e3a8a; }
    .banner.warn { background:#fffbeb; border-color:#fcd34d; color:#78350f; }
    table { width:100%; border-collapse:collapse; font-size:13px; }
    th, td { text-align:left; padding:8px 10px; border-bottom:1px solid var(--border); vertical-align:top; }
    th { color:var(--muted); font-weight:600; font-size:12px; text-transform:uppercase; letter-spacing:.03em; }
    details summary { cursor:pointer; font-weight:600; color:var(--accent); margin-top:10px; }
    pre { background:#0f172a; color:#e2e8f0; padding:12px; border-radius:8px; overflow:auto; font-size:12px; max-height:320px; }
    .htw-list { list-style:none; padding:0; margin:0; }
    .htw-item { padding:12px 0; border-bottom:1px solid var(--border); }
    .htw-item:last-child { border-bottom:none; }
    .method { display:inline-block; padding:1px 6px; border-radius:4px; background:#e2e8f0; font-weight:700; margin-right:6px; }
  </style>
</head>
<body>
  <header class="top">
    <div>
      <h1>Northgrid ERP</h1>
      <div class="sub">Legacy SAML 2.0 Service Provider &amp; Outbound SCIM 2.0 Receiver</div>
    </div>
    <div class="nav-actions">
      <a class="btn btn-secondary" href="${escapeHtml(WIKI_URL)}">Open Northgrid Wiki (OIDC) ↗</a>
      <a class="btn btn-secondary" href="/saml/metadata" target="_blank">SP Metadata XML</a>
      ${assertion
        ? '<a class="btn btn-danger" href="/saml/logout">Sign out everywhere (SAML SLO)</a>'
        : '<a class="btn btn-primary" href="/saml/login">Sign in via LumoAuth (SAML 2.0)</a>'}
    </div>
  </header>

  <main class="layout">
    <div>
      ${missingVars.length > 0 ? `
        <section class="card" style="border-color:#f59e0b">
          <h2>First-run configuration check</h2>
          <p class="muted">Set these variables in <code>examples/apps/northgrid/.env</code> (or run <code>npm run seed</code>):</p>
          <ul>
            ${missingVars.map((m) => `<li><code>${escapeHtml(m.name)}</code> — ${escapeHtml(m.reason)} <a href="${escapeHtml(m.href)}" target="_blank" rel="noreferrer">${escapeHtml(m.label)} →</a></li>`).join('')}
          </ul>
        </section>` : ''}

      ${!publicReady ? `
        <div class="banner warn">
          <strong>Local mode notice:</strong> LumoAuth requires a public <code>https://</code> address for SAML ACS/SLO URLs and Outbound SCIM targets.
          Expose port <code>${PORT}</code> with an HTTPS tunnel, set <code>ERP_PUBLIC_URL=https://&lt;your-tunnel&gt;</code> in <code>.env</code>, and register this SP in the
          <a href="${escapeHtml(PORTAL_URL)}/applications/saml/create" target="_blank" rel="noreferrer">LumoAuth Portal</a>.
        </div>` : ''}

      ${lastNotice ? `<div class="banner">${escapeHtml(lastNotice)}</div>` : ''}

      <section class="card">
        <h2>SAML 2.0 Session &amp; Verified Assertion</h2>
        ${assertion ? `
          <p>
            <span class="pill ok">Signature verified (${escapeHtml(assertion.signatures.algorithm.split('#').pop())})</span>
            <span class="pill">${escapeHtml(assertion.initiation)}</span>
            <span class="pill">${assertion.signatures.responseSigned ? 'Response signed' : 'Response unsigned'} · ${assertion.signatures.assertionSigned ? 'Assertion signed' : 'Assertion unsigned'}</span>
          </p>
          <table>
            <tbody>
              <tr><th>Employee</th><td><strong>${escapeHtml(assertion.displayName)}</strong> (${escapeHtml(assertion.email || assertion.nameId)})</td></tr>
              <tr><th>NameID</th><td class="mono">${escapeHtml(assertion.nameId)}<br/><span class="muted">${escapeHtml(assertion.nameIdFormat)}</span></td></tr>
              <tr><th>Issuer</th><td class="mono">${escapeHtml(assertion.issuer)}</td></tr>
              <tr><th>Audience</th><td class="mono">${escapeHtml(assertion.audiences.join(', '))}</td></tr>
              <tr><th>AuthnInstant</th><td class="mono">${escapeHtml(assertion.authnInstant || 'n/a')} · ${escapeHtml(assertion.authnContextClassRef || 'unspecified')}</td></tr>
              <tr><th>SessionIndex</th><td class="mono">${escapeHtml(assertion.sessionIndex || 'n/a')}</td></tr>
              <tr><th>IdP Cert SHA-256</th><td class="mono">${escapeHtml(assertion.signatures.certificateSha256)}</td></tr>
            </tbody>
          </table>

          <h3 style="margin:16px 0 8px;font-size:14px">Decoded SAML Attributes</h3>
          <table>
            <thead><tr><th>Attribute</th><th>SAML Name</th><th>Value(s)</th></tr></thead>
            <tbody>
              ${assertion.attributes.map((a) => `<tr><td>${escapeHtml(a.friendlyLabel)}</td><td class="mono">${escapeHtml(a.name)}</td><td>${escapeHtml(a.values.join(', '))}</td></tr>`).join('')}
            </tbody>
          </table>

          <details>
            <summary>Inspect raw signed SAML XML</summary>
            <pre>${escapeHtml(assertion.xmlPreview)}</pre>
          </details>
        ` : `
          <p class="muted">No active ERP SAML session. Sign in once in either the Wiki or the ERP — if you already signed in to the Wiki, LumoAuth issues a SAML assertion without asking for your directory password again.</p>
          <p style="display:flex;gap:10px;flex-wrap:wrap">
            <a class="btn btn-primary" href="/saml/login">Sign in with SAML 2.0</a>
            <a class="btn btn-secondary" href="/saml/login?force=1">Force fresh sign-in (ForceAuthn)</a>
          </p>
        `}
      </section>

      <section class="card">
        <h2>Provisioned Directory &amp; Leavers (Outbound SCIM 2.0)</h2>
        <p class="muted">
          Endpoint: <code class="mono">${escapeHtml(PUBLIC_BASE)}/scim/v2</code>.
          When HR or an administrator blocks an account in LumoAuth, outbound SCIM pushes <code>active: false</code> here and immediately terminates ERP sessions.
        </p>
        ${scimSnap.users.length === 0 ? `
          <p class="muted">No SCIM user pushes received yet. Trigger one with <code>npm run leaver:deactivate</code> or update a user in the LumoAuth Portal.</p>
        ` : `
          <table>
            <thead><tr><th>Employee</th><th>SCIM ID</th><th>Status</th><th>Last modified</th></tr></thead>
            <tbody>
              ${scimSnap.users.map((u) => `
                <tr>
                  <td><strong>${escapeHtml(u.displayName)}</strong><br/><span class="mono muted">${escapeHtml(u.userName)}</span></td>
                  <td class="mono">${escapeHtml(u.id)}</td>
                  <td><span class="pill ${u.active ? 'ok' : 'err'}">${u.active ? 'Active' : 'Deactivated (Leaver)'}</span></td>
                  <td class="mono muted">${escapeHtml(u.meta?.lastModified || '')}</td>
                </tr>`).join('')}
            </tbody>
          </table>
        `}

        ${scimSnap.groups.length > 0 ? `
          <h3 style="margin:16px 0 8px;font-size:14px">SCIM Groups (${scimSnap.groups.length})</h3>
          <table>
            <thead><tr><th>Group</th><th>Members</th><th>SCIM ID</th></tr></thead>
            <tbody>
              ${scimSnap.groups.map((g) => `<tr><td>${escapeHtml(g.displayName)}</td><td>${g.members.length}</td><td class="mono">${escapeHtml(g.id)}</td></tr>`).join('')}
            </tbody>
          </table>
        ` : ''}

        ${scimSnap.events.length > 0 ? `
          <details open>
            <summary>Recent SCIM 2.0 deliveries (${scimSnap.events.length})</summary>
            <table>
              <thead><tr><th>Time</th><th>Request</th><th>Status</th><th>Summary</th></tr></thead>
              <tbody>
                ${scimSnap.events.slice(0, 10).map((e) => `<tr><td class="mono muted">${escapeHtml(e.at.slice(11, 19))}</td><td class="mono">${escapeHtml(e.method)} ${escapeHtml(e.path)}</td><td>${e.status}</td><td>${escapeHtml(e.summary)}</td></tr>`).join('')}
              </tbody>
            </table>
          </details>
        ` : ''}
      </section>

      <section class="card">
        <h2>SAML Metadata &amp; Certificates</h2>
        <table>
          <tbody>
            <tr><th>SP Entity ID</th><td class="mono">${escapeHtml(ERP_ENTITY_ID)}</td></tr>
            <tr><th>SP ACS URL</th><td class="mono">${escapeHtml(ERP_ACS_URL)}</td></tr>
            <tr><th>SP SLO URL</th><td class="mono">${escapeHtml(ERP_SLO_URL)}</td></tr>
            <tr><th>SP Signing Cert</th><td class="mono">${escapeHtml(spKeys.cert.sha256)} · <a href="/saml/cert.pem" target="_blank">Download PEM</a></td></tr>
            <tr><th>LumoAuth IdP Metadata</th><td class="mono">${IDP_METADATA_URL ? `<a href="${escapeHtml(IDP_METADATA_URL)}" target="_blank" rel="noreferrer">${escapeHtml(IDP_METADATA_URL)}</a>` : 'Not configured'}</td></tr>
            <tr><th>IdP Signing Cert</th><td class="mono">${cachedIdpMetadata ? `${escapeHtml(cachedIdpMetadata.certificates[0].sha256)} (expires ${escapeHtml(cachedIdpMetadata.certificates[0].validTo)})` : escapeHtml(lastMetadataError || 'Not loaded')}</td></tr>
          </tbody>
        </table>
      </section>
    </div>

    <aside class="card" aria-label="How this works">
      <h2>How this works</h2>
      <p class="muted">Live SAML 2.0 &amp; Outbound SCIM 2.0 exchanges verified by Northgrid ERP.</p>
      <ol class="htw-list">
        ${flowSteps.length === 0 ? '<li class="htw-item muted">Click <strong>Sign in via LumoAuth (SAML 2.0)</strong> or trigger a SCIM leaver update to inspect live protocol exchanges.</li>' : flowSteps.map((s, i) => `
          <li class="htw-item">
            <div><strong>${i + 1}. ${escapeHtml(s.title)}</strong> <span class="pill ${s.state === 'failed' ? 'err' : 'ok'}">${escapeHtml(s.state)}</span></div>
            ${s.request ? `<div class="mono" style="margin-top:4px"><span class="method">${escapeHtml(s.request.method)}</span>${escapeHtml(s.request.url)} ${s.status ? `<strong>${s.status}</strong>` : ''}</div>` : ''}
            ${s.note ? `<div class="muted" style="margin-top:4px">${escapeHtml(s.note)}</div>` : ''}
            ${s.error ? `<div style="color:var(--err);margin-top:4px">${escapeHtml(s.error)}</div>` : ''}
            ${s.docsHref ? `<div style="margin-top:4px"><a href="${escapeHtml(s.docsHref)}" target="_blank" rel="noreferrer">Docs ↗</a></div>` : ''}
          </li>`).join('')}
      </ol>
    </aside>
  </main>
</body>
</html>`);
});

app.listen(PORT, () => {
  console.log(`Northgrid ERP (SAML 2.0 SP + SCIM 2.0 receiver) listening on http://localhost:${PORT}`);
  console.log(`  SP Entity ID: ${ERP_ENTITY_ID}`);
  console.log(`  SP ACS URL:   ${ERP_ACS_URL}`);
  console.log(`  SP SLO URL:   ${ERP_SLO_URL}`);
  console.log(`  SCIM v2 base: ${PUBLIC_BASE}/scim/v2`);
});
