// Kinocast streaming, household, and back-channel logout API (Express 5 + @lumoauth/express).
//
// Responsibilities:
//   1. Verify the access token of a TV (JWT) against the LumoAuth organization's JWKS.
//   2. Check household and profile relationships (`household:northwind-home`,
//      `profile:living-room`, `profile:kids-corner`, `profile:maya-personal`) with
//      `LumoAuthBackend.zanzibar`.
//   3. Ask LumoAuth every few seconds whether the token of each connected TV still
//      works, and push `event: logout` over Server-Sent Events (SSE) when it does not.
//   4. Let the household owner list TVs and remove one, on the TV or on the phone page
//      (`household.mjs`).
//   5. Receive OIDC Back-Channel Logout 1.0 tokens for the phone page on
//      `POST /auth/backchannel-logout`, and check the person's TVs at once.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import {
  LumoAuthBackend,
  LumoAuthApiError,
} from '@lumoauth/express';
import { createHouseholdPage } from './household.mjs';
import { createBackchannelLogoutHandler, createDeviceSessionStore } from './logout.mjs';

// ── Load ../.env automatically when run locally ──────────────────────────────
const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
function loadDotEnv(filePath = resolve(ROOT_DIR, '.env')) {
  if (!existsSync(filePath)) return;
  for (const rawLine of readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    if (!key || (process.env[key] !== undefined && process.env[key] !== '')) continue;
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}
loadDotEnv();

const PORT = Number(process.env.PORT || process.env.API_PORT || 4100);
const LUMOAUTH_URL = (process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
const LUMOAUTH_ORG_ID = (process.env.LUMOAUTH_ORG_ID || '').trim();
const LUMOAUTH_API_KEY = (process.env.LUMOAUTH_API_KEY || '').trim();
const LUMOAUTH_CLIENT_ID = (process.env.LUMOAUTH_CLIENT_ID || '').trim();
const TV_APP_URL = (process.env.TV_APP_URL || 'http://localhost:5174').replace(/\/+$/, '');
const HOUSEHOLD_ID = (process.env.HOUSEHOLD_ID || 'northwind-home').trim();
const BACKCHANNEL_LOGOUT_URI = (process.env.BACKCHANNEL_LOGOUT_URI || '').trim();
const API_URL = (process.env.API_URL || `http://localhost:${PORT}`).replace(/\/+$/, '');
const HOUSEHOLD_CLIENT_ID = (process.env.HOUSEHOLD_CLIENT_ID || '').trim();
const HOUSEHOLD_CLIENT_SECRET = (process.env.HOUSEHOLD_CLIENT_SECRET || '').trim();
const SESSION_SECRET = (process.env.SESSION_SECRET || '').trim();
/** How often the API asks LumoAuth whether the token of a connected TV still works. */
const TV_CHECK_SECONDS = Math.max(2, Number(process.env.TV_CHECK_SECONDS || 10) || 10);

const API_BASE = LUMOAUTH_ORG_ID ? `${LUMOAUTH_URL}/orgs/${LUMOAUTH_ORG_ID}/api/v1` : '';
const DISCOVERY_URL = API_BASE ? `${API_BASE}/.well-known/openid-configuration` : '';

// ── Structured "How this works" server trace logger (never logs raw tokens) ──
function logFlowStep(step, detail = {}) {
  const safe = { ...detail };
  delete safe.token;
  delete safe.accessToken;
  delete safe.refreshToken;
  delete safe.logout_token;
  delete safe.apiKey;
  console.log(`[kinocast-api] ${step}`, Object.keys(safe).length ? JSON.stringify(safe) : '');
}

// ── Lazy LumoAuthBackend (@lumoauth/express) ─────────────────────────────────
let lumoBackend = null;
function getLumoBackend() {
  if (lumoBackend) return lumoBackend;
  if (!LUMOAUTH_ORG_ID || !LUMOAUTH_API_KEY) return null;
  lumoBackend = new LumoAuthBackend({
    baseUrl: LUMOAUTH_URL,
    orgId: LUMOAUTH_ORG_ID,
    secretKey: LUMOAUTH_API_KEY,
    clientId: LUMOAUTH_CLIENT_ID || undefined,
  });
  return lumoBackend;
}

// ── Cached OIDC Discovery + JWKS for local JWT & logout-token verification ───
let oidcPromise = null;
async function getOidcContext() {
  if (!DISCOVERY_URL) {
    throw new Error('LUMOAUTH_ORG_ID is not configured.');
  }
  if (!oidcPromise) {
    oidcPromise = fetch(DISCOVERY_URL, { headers: { Accept: 'application/json' } })
      .then(async (res) => {
        if (!res.ok) throw new Error(`OIDC discovery answered HTTP ${res.status}`);
        const discovery = await res.json();
        if (!discovery.issuer || !discovery.jwks_uri) {
          throw new Error('OIDC discovery document missing issuer or jwks_uri.');
        }
        return {
          issuer: discovery.issuer,
          jwksUri: discovery.jwks_uri,
          jwks: createRemoteJWKSet(new URL(discovery.jwks_uri)),
          discovery,
        };
      })
      .catch((err) => {
        oidcPromise = null;
        throw err;
      });
  }
  return oidcPromise;
}

// ── Fictional Kinocast profiles & streaming catalogue (Northwind Studios) ────
const HOUSEHOLD_PROFILES = [
  {
    id: 'living-room',
    name: 'Living Room',
    subtitle: 'Shared household queue',
    maturity: 'PG-13',
    accent: '#38bdf8',
    avatarInitials: 'LR',
    sharingModel: `Linked to household:${HOUSEHOLD_ID} — every household member inherits viewer.`,
  },
  {
    id: 'kids-corner',
    name: 'Kids Corner',
    subtitle: 'Animated shorts & nature',
    maturity: 'G',
    accent: '#34d399',
    avatarInitials: 'KC',
    sharingModel: `Linked to household:${HOUSEHOLD_ID} — open to every household member.`,
  },
  {
    id: 'maya-personal',
    name: "Maya's Cinema",
    subtitle: "Owner's private watchlist",
    maturity: 'R / Festival',
    accent: '#f59e0b',
    avatarInitials: 'MC',
    sharingModel: 'Private owner profile — only direct owner or explicit viewer may open it.',
  },
];

const CATALOG_BY_PROFILE = {
  'living-room': [
    {
      id: 'north-sea-signal',
      title: 'North Sea Signal',
      year: 2026,
      duration: '1h 48m',
      rating: 'PG-13',
      genre: 'Thriller',
      resolution: '4K HDR',
      backdrop: 'linear-gradient(135deg, #0f172a 0%, #0e7490 55%, #164e63 100%)',
      synopsis:
        'A coastal weather station picks up an unlogged radio beacon sixty miles off Northwind Point.',
    },
    {
      id: 'glacier-express-night',
      title: 'Night Over the Pass',
      year: 2025,
      duration: '52m',
      rating: 'PG',
      genre: 'Documentary',
      resolution: '4K Dolby Vision',
      backdrop: 'linear-gradient(135deg, #1e1b4b 0%, #3730a3 50%, #0f172a 100%)',
      synopsis:
        'Filmed over one winter crossing on the mountain rail line between three alpine valleys.',
    },
    {
      id: 'orbital-garden',
      title: 'The Orbital Garden',
      year: 2026,
      duration: '2h 04m',
      rating: 'PG-13',
      genre: 'Sci-Fi',
      resolution: '4K HDR',
      backdrop: 'linear-gradient(135deg, #064e3b 0%, #0f766e 50%, #1e293b 100%)',
      synopsis:
        'Botanists aboard an aging relay station race to keep an heirloom seed vault alive.',
    },
  ],
  'kids-corner': [
    {
      id: 'paper-lantern-fox',
      title: 'The Paper Lantern Fox',
      year: 2025,
      duration: '28m',
      rating: 'G',
      genre: 'Animation',
      resolution: '4K HDR',
      backdrop: 'linear-gradient(135deg, #065f46 0%, #059669 55%, #047857 100%)',
      synopsis:
        'A curious young fox follows floating town lanterns to find who painted the night sky.',
    },
    {
      id: 'cloud-harbor-express',
      title: 'Cloud Harbor Express',
      year: 2026,
      duration: '44m',
      rating: 'G',
      genre: 'Family Adventure',
      resolution: '4K',
      backdrop: 'linear-gradient(135deg, #0369a1 0%, #0284c7 55%, #0c4a6e 100%)',
      synopsis:
        'Two siblings build a pedal-powered airship to deliver overdue library books above the mist.',
    },
  ],
  'maya-personal': [
    {
      id: 'midnight-projectionist',
      title: 'The Midnight Projectionist',
      year: 2026,
      duration: '2h 18m',
      rating: 'R',
      genre: 'Festival Drama',
      resolution: '4K Mastering',
      backdrop: 'linear-gradient(135deg, #451a03 0%, #b45309 50%, #1c1917 100%)',
      synopsis:
        'An archivist restores a lost 1974 reel in Lisbon and uncovers an uncredited ending.',
    },
    {
      id: 'after-the-monsoon',
      title: 'After the Monsoon',
      year: 2025,
      duration: '1h 54m',
      rating: 'R',
      genre: 'Cinema',
      resolution: '4K HDR',
      backdrop: 'linear-gradient(135deg, #3b0764 0%, #7e22ce 50%, #1e1b4b 100%)',
      synopsis:
        'Three architectural photographers reunite on a tidal island before the sea wall closes.',
    },
  ],
};

const ALL_TITLES = new Map();
for (const [profileId, list] of Object.entries(CATALOG_BY_PROFILE)) {
  for (const item of list) ALL_TITLES.set(item.id, { ...item, profileId });
}

const sessionStore = createDeviceSessionStore();

let traceCounter = 0;
const traceId = (kind) => `${kind}-${Date.now()}-${(traceCounter += 1)}`;

/**
 * Asks LumoAuth (OIDC UserInfo) whether an access token still works.
 * A JWT passes the local JWKS check until it expires, also after the person removed
 * the application's access or signed out everywhere. UserInfo refuses it at once.
 *
 * Answers 'active', 'ended', or 'unknown' when LumoAuth could not be reached.
 */
async function askTokenStatus(accessToken) {
  try {
    const res = await fetch(`${API_BASE}/oauth/userinfo`, {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    });
    if (res.ok) return 'active';
    return res.status === 401 ? 'ended' : 'unknown';
  } catch {
    return 'unknown';
  }
}

/**
 * Checks one connected TV, and signs it out when LumoAuth no longer accepts its token.
 * A token that merely expired is no sign-out: the TV is asked to refresh it.
 */
async function checkDevice(device) {
  const token = sessionStore.tokenOf(device.deviceId);
  if (!token) return;
  if (device.tokenExp && device.tokenExp - 30 <= Date.now() / 1000) {
    sessionStore.sendSse(device.deviceId, 'refresh', { reason: 'token_expiring' });
    return;
  }
  if ((await askTokenStatus(token)) !== 'ended') return;
  // The TV may have registered a newer token while LumoAuth answered.
  if (sessionStore.tokenOf(device.deviceId) !== token) return;

  const { pushedStreams } = sessionStore.signOutDevice(device.deviceId, {
    reason: 'access_ended',
    message: 'LumoAuth no longer accepts the token of this TV. Sign in again to watch.',
    docsHref: 'https://docs.lumoauth.dev/oauth/token-management',
  });
  logFlowStep('device.access_ended', { deviceId: device.deviceId, sub: device.sub, pushedStreams });
}

async function checkDevices(filter = () => true) {
  await Promise.all(
    sessionStore
      .listDevices()
      .filter((d) => d.status === 'active' && d.liveSseConnections > 0 && filter(d))
      .map(checkDevice),
  );
}

/**
 * Verifies the Bearer access token of a TV: signature against the organization's JWKS,
 * issuer, audience, type (`at+jwt`, so an ID token is refused), and the client ID of the
 * TV application. With `live`, LumoAuth confirms as well that the token was not revoked.
 */
async function verifyTvAccessToken(authHeader, { live = false } = {}) {
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) {
    return { ok: false, status: 401, error: 'missing_bearer_token' };
  }
  if (!LUMOAUTH_ORG_ID || !LUMOAUTH_CLIENT_ID) {
    return { ok: false, status: 503, error: 'lumoauth_not_configured' };
  }

  const started = Date.now();
  let oidc;
  try {
    oidc = await getOidcContext();
  } catch {
    return { ok: false, status: 503, error: 'lumoauth_unreachable' };
  }

  let payload;
  try {
    ({ payload } = await jwtVerify(token, oidc.jwks, {
      issuer: oidc.issuer,
      audience: LUMOAUTH_CLIENT_ID,
      typ: 'at+jwt',
      requiredClaims: ['sub', 'exp', 'iat'],
    }));
  } catch (err) {
    return {
      ok: false,
      status: 401,
      error: 'invalid_token',
      detail: err instanceof Error ? err.message : 'Verification failed',
    };
  }
  if (payload.client_id !== LUMOAUTH_CLIENT_ID) {
    return { ok: false, status: 401, error: 'client_mismatch' };
  }

  if (sessionStore.isTokenRevoked({ sub: payload.sub, iat: payload.iat })) {
    logFlowStep('token.rejected_revoked', { sub: payload.sub, elapsedMs: Date.now() - started });
    return { ok: false, status: 401, error: 'session_revoked' };
  }
  if (live) {
    const status = await askTokenStatus(token);
    if (status === 'ended') return { ok: false, status: 401, error: 'session_revoked' };
    if (status === 'unknown') return { ok: false, status: 503, error: 'lumoauth_unreachable' };
  }

  return {
    ok: true,
    token,
    viewer: {
      sub: payload.sub,
      email: typeof payload.email === 'string' ? payload.email : null,
      name: payload.name || payload.email || payload.sub,
      clientId: payload.client_id,
      iat: payload.iat,
      exp: payload.exp,
      scope: typeof payload.scope === 'string' ? payload.scope : '',
    },
    trace: {
      id: traceId('verify'),
      title: live
        ? 'Verified the TV access token against the JWKS and asked UserInfo whether it still works'
        : 'Verified the TV access token against the organization JWKS',
      state: 'done',
      request: {
        method: 'GET',
        url: live ? `${API_BASE}/oauth/userinfo` : `${API_BASE}/.well-known/jwks.json`,
      },
      status: 200,
      elapsedMs: Date.now() - started,
      note: `Subject ${payload.sub}, client ${payload.client_id}.`,
      docsHref: 'https://docs.lumoauth.dev/oauth/token-management',
    },
  };
}

function requireTvToken(options) {
  return async (req, res, next) => {
    const result = await verifyTvAccessToken(req.get('Authorization'), options);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, detail: result.detail });
      return;
    }
    req.viewer = result.viewer;
    req.tvToken = result.token;
    req.verifyTrace = result.trace;
    next();
  };
}

/**
 * Ends every LumoAuth session and token of the account that a TV uses, then signs out
 * the TVs of that account. LumoAuth has no smaller unit for this: a TV is one of the
 * token holders of its person, not a session that can be ended by itself.
 */
async function removeDevice({ device, actorSub, actorLabel }) {
  const started = Date.now();
  const url = `${API_BASE}/admin/users/${encodeURIComponent(device.sub)}/sessions/revoke`;
  let status = null;
  let error = null;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'X-API-Key': LUMOAUTH_API_KEY, Accept: 'application/json' },
    });
    status = res.status;
    if (!res.ok) error = 'LumoAuth refused to end the sessions. The API key needs admin:sessions:write.';
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }

  // The API refuses the tokens of this account from now on, whatever LumoAuth answered.
  sessionStore.revokeTokensOf(device.sub);
  let pushedStreams = 0;
  for (const tv of sessionStore.listDevices()) {
    if (tv.sub !== device.sub || tv.status !== 'active') continue;
    pushedStreams += sessionStore.signOutDevice(tv.deviceId, {
      reason: 'owner_removed_device',
      message:
        tv.deviceId === device.deviceId
          ? `Removed by ${actorLabel}. This TV is signed out.`
          : `${actorLabel} removed another TV of this account. Sign in again to watch.`,
      docsHref: 'https://docs.lumoauth.dev/user-guide/user-management/sessions',
    }).pushedStreams;
  }
  logFlowStep('device.removed', { deviceId: device.deviceId, actorSub, lumoRevokeStatus: status, pushedStreams });

  return {
    lumoRevokeStatus: status,
    pushedStreams,
    error,
    trace: {
      id: traceId('revoke-sessions'),
      title: 'Ended the LumoAuth sessions and tokens of the account on that TV',
      state: error ? 'failed' : 'done',
      request: { method: 'POST', url },
      status: status ?? undefined,
      elapsedMs: Date.now() - started,
      note: error ? undefined : 'Every browser session, access token and refresh token of the account ended.',
      error: error ?? undefined,
      docsHref: 'https://docs.lumoauth.dev/api-reference/sessions',
    },
  };
}

/**
 * Checks a single Zanzibar relationship via `@lumoauth/express` (`LumoAuthBackend.zanzibar`)
 * and returns both the boolean decision and a structured trace entry.
 */
async function checkRelationship({ object, relation, subject, label }) {
  const lumo = getLumoBackend();
  const started = Date.now();
  if (!lumo) {
    return {
      allowed: false,
      error: 'LUMOAUTH_API_KEY is not configured on the streaming API.',
      trace: {
        id: traceId('zanzibar'),
        title: label || `Check ${object}#${relation}`,
        state: 'failed',
        request: { method: 'POST', url: `${LUMOAUTH_URL}/api/v1/authz/zanzibar/check` },
        status: 503,
        elapsedMs: Date.now() - started,
        error: 'LUMOAUTH_API_KEY is missing in .env.',
        docsHref: 'https://docs.lumoauth.dev/authorization/zanzibar',
      },
    };
  }

  try {
    const allowed = await lumo.zanzibar.check({ object, relation, subject });
    logFlowStep('zanzibar.check', {
      object,
      relation,
      subject,
      allowed,
      elapsedMs: Date.now() - started,
      docs: 'https://docs.lumoauth.dev/authorization/zanzibar',
    });
    return {
      allowed,
      error: null,
      trace: {
        id: traceId('zanzibar'),
        title: label || `Zanzibar check: ${object}#${relation}`,
        state: 'done',
        request: { method: 'POST', url: `${LUMOAUTH_URL}/api/v1/authz/zanzibar/check` },
        status: 200,
        elapsedMs: Date.now() - started,
        note: `${subject} -> ${object}#${relation}: ${allowed ? 'allowed' : 'denied'}.`,
        payload: { object, relation, subject, allowed },
        docsHref: 'https://docs.lumoauth.dev/authorization/zanzibar',
      },
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logFlowStep('zanzibar.check.error', { object, relation, subject, message });
    return {
      allowed: false,
      error: message,
      trace: {
        id: traceId('zanzibar'),
        title: label || `Zanzibar check: ${object}#${relation}`,
        state: 'failed',
        request: { method: 'POST', url: `${LUMOAUTH_URL}/api/v1/authz/zanzibar/check` },
        status: err instanceof LumoAuthApiError ? (err.statusCode ?? 500) : 500,
        elapsedMs: Date.now() - started,
        error: message,
        docsHref: 'https://docs.lumoauth.dev/authorization/zanzibar',
      },
    };
  }
}

/** Collects leaf subjects from a Zanzibar `expand` userset tree. */
function collectTreeSubjects(node) {
  if (!node || typeof node !== 'object') return [];
  const direct = Array.isArray(node.subjects) ? node.subjects : [];
  const nested = Array.isArray(node.children) ? node.children.flatMap(collectTreeSubjects) : [];
  return [...new Set([...direct, ...nested])];
}

function visibleDevices(sub, isOwner) {
  const active = sessionStore.listDevices().filter((d) => d.status === 'active');
  return isOwner ? active : active.filter((d) => d.sub === sub);
}

/** The household owner may remove every TV, and everyone may remove their own. */
async function authorizeRemoval(sub, deviceId) {
  const ownerCheck = await checkRelationship({
    object: `household:${HOUSEHOLD_ID}`,
    relation: 'owner',
    subject: `user:${sub}`,
    label: `Authorize TV removal (household:${HOUSEHOLD_ID}#owner)`,
  });
  const device = sessionStore.getDevice(deviceId);
  const base = { trace: ownerCheck.trace };
  // The same answer for an unknown TV and a TV of someone else.
  if (!ownerCheck.allowed && device?.sub !== sub) {
    return {
      ...base,
      status: 403,
      error: 'owner_required',
      message: 'Only the household owner may remove the TV of another family member.',
    };
  }
  if (!device || device.status !== 'active') {
    return { ...base, status: 404, error: 'device_not_found', message: 'That TV is not signed in.' };
  }
  return { ...base, device };
}

const household = createHouseholdPage({
  baseUrl: LUMOAUTH_URL,
  orgId: LUMOAUTH_ORG_ID,
  clientId: HOUSEHOLD_CLIENT_ID,
  clientSecret: HOUSEHOLD_CLIENT_SECRET,
  sessionSecret: SESSION_SECRET,
  publicUrl: API_URL,
  householdId: HOUSEHOLD_ID,
  listDevicesFor: async (sub) => {
    const owner = await checkRelationship({
      object: `household:${HOUSEHOLD_ID}`,
      relation: 'owner',
      subject: `user:${sub}`,
      label: 'Phone page: household owner',
    });
    return { isOwner: owner.allowed, devices: visibleDevices(sub, owner.allowed) };
  },
  removeDeviceAs: async (user, deviceId) => {
    const decision = await authorizeRemoval(user.sub, deviceId);
    if (!decision.device) return { ok: false, status: decision.status, message: decision.message };
    const removed = await removeDevice({
      device: decision.device,
      actorSub: user.sub,
      actorLabel: user.email || user.name || user.sub,
    });
    household.endSessionsOf(decision.device.sub);
    return removed.error
      ? { ok: false, status: 502, message: removed.error }
      : { ok: true, ownAccount: decision.device.sub === user.sub };
  },
});

// ── Express Application ──────────────────────────────────────────────────────
export function createApp() {
  const app = express();

  // CORS for the 10-foot React + Vite TV app
  app.use((req, res, next) => {
    const origin = req.get('Origin');
    if (origin === TV_APP_URL) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Kinocast-Device-Id');
    }
    if (req.method === 'OPTIONS') {
      res.sendStatus(204);
      return;
    }
    next();
  });

  app.use(express.json({ limit: '16kb' }));

  // ── Health & first-run configuration status ────────────────────────────────
  app.get('/health', (_req, res) => {
    const missing = [];
    if (!LUMOAUTH_ORG_ID) missing.push('LUMOAUTH_ORG_ID');
    if (!LUMOAUTH_API_KEY) missing.push('LUMOAUTH_API_KEY');
    if (!LUMOAUTH_CLIENT_ID) missing.push('LUMOAUTH_CLIENT_ID');
    if (!HOUSEHOLD_CLIENT_ID) missing.push('HOUSEHOLD_CLIENT_ID');
    if (!HOUSEHOLD_CLIENT_SECRET) missing.push('HOUSEHOLD_CLIENT_SECRET');
    if (!SESSION_SECRET) missing.push('SESSION_SECRET');

    res.json({
      status: 'ok',
      service: 'kinocast-api',
      configured: missing.length === 0,
      missing,
      orgId: LUMOAUTH_ORG_ID || null,
      clientId: LUMOAUTH_CLIENT_ID || null,
      householdId: HOUSEHOLD_ID,
      backchannelLogoutUri: BACKCHANNEL_LOGOUT_URI || null,
      connectedDevices: sessionStore.listDevices().filter((d) => d.status === 'active').length,
    });
  });

  // ── OIDC Back-Channel Logout 1.0 receiver ──────────────────────────────────
  // LumoAuth POSTs `logout_token=<JWT>` when a browser sign-in that reached the phone
  // page ends: a sign-out, a revoked session, or "sign out everywhere".
  app.post(
    '/auth/backchannel-logout',
    express.urlencoded({ extended: false, limit: '16kb' }),
    createBackchannelLogoutHandler({
      getOidcContext,
      clientId: HOUSEHOLD_CLIENT_ID,
      seenJtis: sessionStore.seenJtis,
      onLog: logFlowStep,
      onVerified: ({ sub }) => {
        const endedPages = household.endSessionsOf(sub);
        // A plain sign-out on the phone leaves the TV signed in. "Sign out everywhere"
        // ends its tokens too, and then LumoAuth refuses them already.
        void checkDevices((d) => !sub || d.sub === sub);
        return { endedPages };
      },
    }),
  );

  // ── Register TV device and mint a single-use SSE ticket ────────────────────
  app.post('/api/devices/register', requireTvToken({ live: true }), (req, res) => {
    const deviceId =
      typeof req.body?.deviceId === 'string' && /^[\w-]{8,64}$/.test(req.body.deviceId)
        ? req.body.deviceId
        : undefined;
    const deviceName =
      typeof req.body?.deviceName === 'string' && req.body.deviceName.trim()
        ? req.body.deviceName.trim().slice(0, 60)
        : 'Living Room TV';

    const registered = sessionStore.registerDevice({
      deviceId,
      deviceName,
      sub: req.viewer.sub,
      email: req.viewer.email,
      name: req.viewer.name,
      clientId: req.viewer.clientId,
      tokenIat: req.viewer.iat,
      tokenExp: req.viewer.exp,
      accessToken: req.tvToken,
    });
    if (!registered) {
      res.status(409).json({ error: 'device_in_use', message: 'Another account is watching on this TV.' });
      return;
    }
    const { device, streamTicket } = registered;

    logFlowStep('device.registered', {
      deviceId: device.deviceId,
      deviceName: device.deviceName,
      sub: device.sub,
    });

    res.json({
      device,
      streamTicket,
      traces: [req.verifyTrace],
    });
  });

  // ── The viewer signed out on the TV itself ─────────────────────────────────
  app.post('/api/devices/sign-out', requireTvToken(), (req, res) => {
    const device = sessionStore.getDevice(req.get('X-Kinocast-Device-Id') || '');
    if (device?.sub === req.viewer.sub) sessionStore.forgetDevice(device.deviceId);
    res.sendStatus(204);
  });

  // ── Live Server-Sent Events stream for instant remote sign-out ─────────────
  app.get('/api/devices/:deviceId/events', (req, res) => {
    const deviceId = req.params.deviceId;
    const ticket = typeof req.query.ticket === 'string' ? req.query.ticket : '';
    const attached = sessionStore.attachSseClient({ deviceId, ticket, res });
    if (!attached.ok) {
      res.status(401).json({ error: attached.error });
    }
  });

  // ── Household profiles filtered & annotated with Zanzibar ReBAC ────────────
  app.get('/api/profiles', requireTvToken(), async (req, res) => {
    const subject = `user:${req.viewer.sub}`;
    const householdObject = `household:${HOUSEHOLD_ID}`;
    const traces = [req.verifyTrace];

    const [ownerRes, memberRes] = await Promise.all([
      checkRelationship({
        object: householdObject,
        relation: 'owner',
        subject,
        label: `Check household owner (${householdObject}#owner)`,
      }),
      checkRelationship({
        object: householdObject,
        relation: 'member',
        subject,
        label: `Check household member (${householdObject}#member)`,
      }),
    ]);
    traces.push(ownerRes.trace, memberRes.trace);

    const lumo = getLumoBackend();
    const profileResults = await Promise.all(
      HOUSEHOLD_PROFILES.map(async (profile) => {
        const object = `profile:${profile.id}`;
        const viewerCheck = await checkRelationship({
          object,
          relation: 'viewer',
          subject,
          label: `Check profile viewer (${object}#viewer)`,
        });
        traces.push(viewerCheck.trace);

        let expandedSubjects = [];
        if (lumo) {
          try {
            const tree = await lumo.zanzibar.expand({ object, relation: 'viewer' });
            expandedSubjects = collectTreeSubjects(tree);
          } catch {
            // Optional diagnostic expansion; check() already answered authoritatively.
          }
        }

        return {
          ...profile,
          object,
          allowed: viewerCheck.allowed,
          checkError: viewerCheck.error,
          expandedSubjects,
          titleCount: (CATALOG_BY_PROFILE[profile.id] ?? []).length,
        };
      }),
    );

    res.json({
      viewer: req.viewer,
      household: {
        id: HOUSEHOLD_ID,
        name: 'Northwind Family',
        object: householdObject,
        isOwner: ownerRes.allowed,
        isMember: memberRes.allowed,
      },
      profiles: profileResults,
      traces,
    });
  });

  // ── Profile catalogue guarded by Zanzibar profile#viewer ───────────────────
  app.get('/api/profiles/:profileId/catalog', requireTvToken(), async (req, res) => {
    const profileId = req.params.profileId;
    const profile = HOUSEHOLD_PROFILES.find((p) => p.id === profileId);
    if (!profile) {
      res.status(404).json({ error: 'profile_not_found' });
      return;
    }

    const deviceId = req.get('X-Kinocast-Device-Id') || '';
    const subject = `user:${req.viewer.sub}`;
    const object = `profile:${profileId}`;
    const check = await checkRelationship({
      object,
      relation: 'viewer',
      subject,
      label: `Authorize profile catalog (${object}#viewer)`,
    });

    if (!check.allowed) {
      res.status(403).json({
        error: 'relationship_denied',
        message: `LumoAuth Zanzibar denied ${subject} as viewer of ${object}.`,
        profile,
        traces: [req.verifyTrace, check.trace],
      });
      return;
    }

    if (deviceId) sessionStore.updateDeviceProfile(deviceId, req.viewer.sub, profileId);

    res.json({
      profile,
      titles: CATALOG_BY_PROFILE[profileId] ?? [],
      traces: [req.verifyTrace, check.trace],
    });
  });

  // ── Start playback (JWT, revocation at LumoAuth, and the relationship) ─────
  app.post('/api/streams/:titleId/play', requireTvToken({ live: true }), async (req, res) => {
    const entry = ALL_TITLES.get(req.params.titleId);
    if (!entry) {
      res.status(404).json({ error: 'title_not_found' });
      return;
    }

    const subject = `user:${req.viewer.sub}`;
    const object = `profile:${entry.profileId}`;
    const check = await checkRelationship({
      object,
      relation: 'viewer',
      subject,
      label: `Authorize stream playback (${object}#viewer)`,
    });

    if (!check.allowed) {
      res.status(403).json({
        error: 'relationship_denied',
        message: `Your account does not hold viewer access to ${object}.`,
        traces: [req.verifyTrace, check.trace],
      });
      return;
    }

    res.json({
      stream: {
        streamId: `strm_${entry.id}_${Date.now().toString(36)}`,
        title: entry,
        startedAt: new Date().toISOString(),
        bitrateMbps: 18.4,
        audio: 'Dolby Atmos 5.1',
        chapters: [
          { atSeconds: 0, label: 'Opening Titles' },
          { atSeconds: 18, label: 'The Signal Arrives' },
          { atSeconds: 42, label: 'Crossing the Ridge' },
        ],
      },
      traces: [req.verifyTrace, check.trace],
    });
  });

  // ── Connected TVs, for the panel on the TV ─────────────────────────────────
  app.get('/api/household/devices', requireTvToken(), async (req, res) => {
    const ownerCheck = await checkRelationship({
      object: `household:${HOUSEHOLD_ID}`,
      relation: 'owner',
      subject: `user:${req.viewer.sub}`,
      label: `Check who may manage TVs (household:${HOUSEHOLD_ID}#owner)`,
    });
    res.json({
      isOwner: ownerCheck.allowed,
      devices: visibleDevices(req.viewer.sub, ownerCheck.allowed),
      householdUrl: `${API_URL}/household`,
      accountAppsUrl: `${LUMOAUTH_URL}/account/consents`,
      traces: [req.verifyTrace, ownerCheck.trace],
    });
  });

  // ── Remove a TV ────────────────────────────────────────────────────────────
  app.post('/api/household/devices/:deviceId/revoke', requireTvToken({ live: true }), async (req, res) => {
    const decision = await authorizeRemoval(req.viewer.sub, req.params.deviceId);
    const traces = [req.verifyTrace, decision.trace];
    if (!decision.device) {
      res.status(decision.status).json({ error: decision.error, message: decision.message, traces });
      return;
    }
    const removed = await removeDevice({
      device: decision.device,
      actorSub: req.viewer.sub,
      actorLabel: req.viewer.email || req.viewer.name,
    });
    res.status(removed.error ? 502 : 200).json({
      revoked: true,
      deviceId: decision.device.deviceId,
      lumoRevokeStatus: removed.lumoRevokeStatus,
      pushedStreams: removed.pushedStreams,
      message: removed.error ?? undefined,
      traces: [...traces, removed.trace],
    });
  });

  // ── The phone page: sign in, see the TVs, remove one ───────────────────────
  app.use(household.router);

  return app;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const app = createApp();
  setInterval(() => void checkDevices(), TV_CHECK_SECONDS * 1000).unref();
  app.listen(PORT, () => {
    console.log(`Kinocast streaming API listening on http://localhost:${PORT}`);
    console.log(`  Organization: ${LUMOAUTH_ORG_ID || '(not set — see .env.example)'}`);
    console.log(`  Phone page for the household: ${API_URL}/household`);
    console.log(`  Back-channel logout endpoint: POST ${API_URL}/auth/backchannel-logout`);
  });
}
