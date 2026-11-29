// Kinocast Streaming, Household ReBAC, and Back-Channel Logout API (Express 5 + @lumoauth/express).
//
// Responsibilities:
//   1. Verify TV Bearer access tokens against the LumoAuth organization's JWKS
//      (with @lumoauth/express UserInfo fallback for opaque tokens) and enforce
//      immediate revocation after back-channel logout.
//   2. Check household & profile Zanzibar relationships (`household:northwind-home`,
//      `profile:living-room`, `profile:kids-corner`, `profile:maya-personal`) using
//      `@lumoauth/express` (`LumoAuthBackend.zanzibar`).
//   3. Receive OIDC Back-Channel Logout 1.0 tokens on `POST /auth/backchannel-logout`,
//      invalidate matching TV sessions immediately, and push live `event: logout`
//      frames over Server-Sent Events (SSE).
//   4. Let household owners list connected TVs and remove a TV from the sofa,
//      calling LumoAuth's session revocation Admin API and broadcasting SSE logout.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import {
  LumoAuthBackend,
  LumoAuthApiError,
  LumoAuthRateLimitError,
} from '@lumoauth/express';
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

function looksLikeJwt(token) {
  return typeof token === 'string' && token.split('.').length === 3;
}

/**
 * Verifies the TV's Bearer access token:
 *   - JWT access token (`accessTokenFormat: "jwt"`): verified locally via organization JWKS.
 *   - Opaque access token fallback: verified via `@lumoauth/express` `lumo.auth.getUserInfo()`.
 * Also enforces immediate local revocation after OIDC Back-Channel Logout.
 */
async function verifyTvAccessToken(authHeader, deviceIdHeader) {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return { ok: false, status: 401, error: 'missing_bearer_token' };
  }
  const token = authHeader.slice(7).trim();
  if (!token) {
    return { ok: false, status: 401, error: 'missing_bearer_token' };
  }
  if (!LUMOAUTH_ORG_ID) {
    return { ok: false, status: 503, error: 'lumoauth_not_configured' };
  }

  const started = Date.now();
  try {
    let sub = null;
    let email = null;
    let name = null;
    let sid = null;
    let clientId = null;
    let iat = null;
    let exp = null;
    let scope = '';
    let verificationMethod = 'jwks';

    if (looksLikeJwt(token)) {
      const oidc = await getOidcContext();
      const { payload } = await jwtVerify(token, oidc.jwks, {
        issuer: oidc.issuer,
      });
      sub = typeof payload.sub === 'string' ? payload.sub : null;
      email = typeof payload.email === 'string' ? payload.email : null;
      name = typeof payload.name === 'string' ? payload.name : null;
      sid = typeof payload.sid === 'string' ? payload.sid : null;
      clientId =
        typeof payload.client_id === 'string'
          ? payload.client_id
          : typeof payload.azp === 'string'
            ? payload.azp
            : null;
      iat = typeof payload.iat === 'number' ? payload.iat : null;
      exp = typeof payload.exp === 'number' ? payload.exp : null;
      scope = typeof payload.scope === 'string' ? payload.scope : '';
      if (LUMOAUTH_CLIENT_ID && clientId && clientId !== LUMOAUTH_CLIENT_ID) {
        return { ok: false, status: 401, error: 'client_mismatch' };
      }
    } else {
      verificationMethod = 'userinfo';
      const lumo = getLumoBackend();
      const userInfo = lumo
        ? await lumo.auth.getUserInfo(token)
        : await fetch(`${API_BASE}/oauth/userinfo`, {
            headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
          }).then(async (r) => {
            if (!r.ok) throw new Error(`userinfo HTTP ${r.status}`);
            return r.json();
          });
      sub = userInfo.sub ? String(userInfo.sub) : null;
      email = userInfo.email ? String(userInfo.email) : null;
      name = userInfo.name ? String(userInfo.name) : null;
    }

    if (!sub) {
      return { ok: false, status: 401, error: 'invalid_token' };
    }

    // Immediate revocation check (triggered by OIDC Back-Channel Logout or owner removal).
    const revoked = sessionStore.isSessionRevoked({
      deviceId: deviceIdHeader || null,
      sub,
      sid,
      iat,
    });
    if (revoked.revoked) {
      logFlowStep('token.rejected_revoked', {
        sub,
        deviceId: deviceIdHeader || null,
        reason: revoked.reason,
        elapsedMs: Date.now() - started,
      });
      return { ok: false, status: 401, error: 'session_revoked', reason: revoked.reason };
    }

    // Enrich email/name from UserInfo once if the JWT access token omits them.
    if (!email || !name) {
      const lumo = getLumoBackend();
      if (lumo) {
        try {
          const userInfo = await lumo.auth.getUserInfo(token);
          email = email || (userInfo.email ? String(userInfo.email) : null);
          name = name || (userInfo.name ? String(userInfo.name) : null);
        } catch {
          // Non-fatal: JWT sub is already verified.
        }
      }
    }

    return {
      ok: true,
      viewer: {
        sub,
        email,
        name: name || email || sub,
        sid,
        clientId,
        iat,
        exp,
        scope,
        verificationMethod,
      },
      trace: {
        id: `verify-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        title:
          verificationMethod === 'jwks'
            ? 'Verified TV JWT access token against organization JWKS'
            : 'Verified TV access token via OIDC UserInfo',
        state: 'done',
        request: {
          method: 'GET',
          url:
            verificationMethod === 'jwks'
              ? `${API_BASE}/.well-known/jwks.json`
              : `${API_BASE}/oauth/userinfo`,
        },
        status: 200,
        elapsedMs: Date.now() - started,
        note: `Confirmed active subject ${sub}${clientId ? ` for client ${clientId}` : ''}.`,
        docsHref: 'https://docs.lumoauth.dev/oauth/token-management',
      },
    };
  } catch (err) {
    if (err instanceof LumoAuthRateLimitError) {
      return { ok: false, status: 429, error: 'rate_limited', retryAfter: err.retryAfter };
    }
    if (err instanceof LumoAuthApiError) {
      return { ok: false, status: 401, error: err.code || 'invalid_token' };
    }
    return {
      ok: false,
      status: 401,
      error: 'invalid_token',
      detail: err instanceof Error ? err.message : 'Verification failed',
    };
  }
}

async function requireTvToken(req, res, next) {
  const deviceId = req.get('X-Kinocast-Device-Id') || '';
  const result = await verifyTvAccessToken(req.get('Authorization'), deviceId);
  if (!result.ok) {
    if (result.retryAfter) res.set('Retry-After', String(result.retryAfter));
    res.status(result.status).json({
      error: result.error,
      reason: result.reason,
      detail: result.detail,
    });
    return;
  }
  req.viewer = result.viewer;
  req.verifyTrace = result.trace;
  next();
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
        id: `zanzibar-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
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
        id: `zanzibar-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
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
        id: `zanzibar-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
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

// ── Express Application ──────────────────────────────────────────────────────
export function createApp() {
  const app = express();

  // CORS for the 10-foot React + Vite TV app
  app.use((req, res, next) => {
    const origin = req.get('Origin');
    if (origin && (origin === TV_APP_URL || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin))) {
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

  app.use(express.json());

  // ── Health & first-run configuration status ────────────────────────────────
  app.get('/health', (_req, res) => {
    const missing = [];
    if (!LUMOAUTH_ORG_ID) missing.push('LUMOAUTH_ORG_ID');
    if (!LUMOAUTH_API_KEY) missing.push('LUMOAUTH_API_KEY');
    if (!LUMOAUTH_CLIENT_ID) missing.push('LUMOAUTH_CLIENT_ID');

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
  // LumoAuth POSTs `application/x-www-form-urlencoded` with `logout_token=<JWT>`
  // when a user signs out, revokes a session, or signs out everywhere.
  app.post(
    '/auth/backchannel-logout',
    express.urlencoded({ extended: false }),
    createBackchannelLogoutHandler({
      getOidcContext,
      clientId: LUMOAUTH_CLIENT_ID,
      sessionStore,
      onLog: logFlowStep,
    }),
  );

  // ── Register TV device and mint a single-use SSE ticket ────────────────────
  app.post('/api/devices/register', requireTvToken, (req, res) => {
    const deviceId = typeof req.body?.deviceId === 'string' ? req.body.deviceId : undefined;
    const deviceName =
      typeof req.body?.deviceName === 'string' && req.body.deviceName.trim()
        ? req.body.deviceName.trim().slice(0, 60)
        : 'Living Room TV';

    const { device, streamTicket } = sessionStore.registerDevice({
      deviceId,
      deviceName,
      sub: req.viewer.sub,
      email: req.viewer.email,
      name: req.viewer.name,
      sid: req.viewer.sid,
      clientId: req.viewer.clientId || LUMOAUTH_CLIENT_ID,
      tokenIat: req.viewer.iat,
    });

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
  app.get('/api/profiles', requireTvToken, async (req, res) => {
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
  app.get('/api/profiles/:profileId/catalog', requireTvToken, async (req, res) => {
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

    if (deviceId) sessionStore.updateDeviceProfile(deviceId, profileId);

    res.json({
      profile,
      titles: CATALOG_BY_PROFILE[profileId] ?? [],
      traces: [req.verifyTrace, check.trace],
    });
  });

  // ── Start playback (re-verifies JWT + session revocation + Zanzibar) ───────
  app.post('/api/streams/:titleId/play', requireTvToken, async (req, res) => {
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

  // ── Household devices & LumoAuth active sessions (sofa management) ─────────
  app.get('/api/household/devices', requireTvToken, async (req, res) => {
    const subject = `user:${req.viewer.sub}`;
    const ownerCheck = await checkRelationship({
      object: `household:${HOUSEHOLD_ID}`,
      relation: 'owner',
      subject,
      label: `Check device-management privilege (household:${HOUSEHOLD_ID}#owner)`,
    });
    const traces = [req.verifyTrace, ownerCheck.trace];

    let lumoSessions = [];
    if (API_BASE && LUMOAUTH_API_KEY) {
      const started = Date.now();
      try {
        const sessRes = await fetch(`${API_BASE}/admin/users/${encodeURIComponent(req.viewer.sub)}/sessions`, {
          headers: { 'X-API-Key': LUMOAUTH_API_KEY, Accept: 'application/json' },
        });
        if (sessRes.ok) {
          const payload = await sessRes.json();
          lumoSessions = Array.isArray(payload?.data) ? payload.data : [];
          traces.push({
            id: `sessions-${Date.now()}`,
            title: 'Listed active LumoAuth sessions for this account',
            state: 'done',
            request: {
              method: 'GET',
              url: `/orgs/${LUMOAUTH_ORG_ID}/api/v1/admin/users/${req.viewer.sub}/sessions`,
            },
            status: sessRes.status,
            elapsedMs: Date.now() - started,
            note: `Found ${lumoSessions.length} active session(s) in LumoAuth.`,
            docsHref: 'https://docs.lumoauth.dev/user-guide/user-management/sessions',
          });
        }
      } catch {
        // Optional enrichment when API key has admin:sessions:read.
      }
    }

    const allDevices = sessionStore.listDevices();
    const visibleDevices = ownerCheck.allowed
      ? allDevices
      : allDevices.filter((d) => d.sub === req.viewer.sub);

    res.json({
      isOwner: ownerCheck.allowed,
      devices: visibleDevices,
      lumoSessions,
      recentLogoutEvents: sessionStore.getLogoutEvents().slice(0, 10),
      accountSessionsUrl: `${LUMOAUTH_URL}/account/sessions`,
      traces,
    });
  });

  // ── Remove a TV from the sofa (revokes LumoAuth sessions + SSE logout) ─────
  app.post('/api/household/devices/:deviceId/revoke', requireTvToken, async (req, res) => {
    const targetId = req.params.deviceId;
    const targetDevice = sessionStore.getDevice(targetId);
    const subject = `user:${req.viewer.sub}`;
    const ownerCheck = await checkRelationship({
      object: `household:${HOUSEHOLD_ID}`,
      relation: 'owner',
      subject,
      label: `Authorize TV removal (household:${HOUSEHOLD_ID}#owner)`,
    });
    const traces = [req.verifyTrace, ownerCheck.trace];

    const isOwnDevice = targetDevice && targetDevice.sub === req.viewer.sub;
    if (!ownerCheck.allowed && !isOwnDevice) {
      res.status(403).json({
        error: 'owner_required',
        message: 'Only the household owner may remove another household member TV.',
        traces,
      });
      return;
    }

    const targetSub = targetDevice?.sub || req.viewer.sub;
    let lumoRevokeStatus = null;

    // Ask LumoAuth to end every session and revoke every access/refresh token of the device's user.
    if (API_BASE && LUMOAUTH_API_KEY && targetSub) {
      const started = Date.now();
      try {
        const revokeRes = await fetch(
          `${API_BASE}/admin/users/${encodeURIComponent(targetSub)}/sessions/revoke`,
          {
            method: 'POST',
            headers: { 'X-API-Key': LUMOAUTH_API_KEY, Accept: 'application/json' },
          },
        );
        lumoRevokeStatus = revokeRes.status;
        traces.push({
          id: `revoke-sessions-${Date.now()}`,
          title: 'Revoked LumoAuth sessions and tokens for device account',
          state: revokeRes.ok ? 'done' : 'failed',
          request: {
            method: 'POST',
            url: `/orgs/${LUMOAUTH_ORG_ID}/api/v1/admin/users/${targetSub}/sessions/revoke`,
          },
          status: revokeRes.status,
          elapsedMs: Date.now() - started,
          note: revokeRes.ok
            ? 'Ended sessions and revoked access/refresh tokens in LumoAuth.'
            : 'Grant admin:sessions:write on LUMOAUTH_API_KEY to revoke sessions in LumoAuth too.',
          docsHref: 'https://docs.lumoauth.dev/api-reference/sessions',
        });
      } catch (err) {
        traces.push({
          id: `revoke-sessions-${Date.now()}`,
          title: 'Revoke LumoAuth sessions',
          state: 'failed',
          request: {
            method: 'POST',
            url: `/orgs/${LUMOAUTH_ORG_ID}/api/v1/admin/users/${targetSub}/sessions/revoke`,
          },
          error: err instanceof Error ? err.message : String(err),
          docsHref: 'https://docs.lumoauth.dev/api-reference/sessions',
        });
      }
    }

    const { event } = sessionStore.invalidateDevice({
      deviceId: targetId,
      reason: 'owner_removed_device',
      actorEmail: req.viewer.email || req.viewer.name,
    });

    logFlowStep('device.removed', {
      deviceId: targetId,
      actorSub: req.viewer.sub,
      lumoRevokeStatus,
      pushedStreams: event.pushedStreams,
    });

    res.json({
      revoked: true,
      deviceId: targetId,
      lumoRevokeStatus,
      pushedStreams: event.pushedStreams,
      traces,
    });
  });

  return app;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const app = createApp();
  app.listen(PORT, () => {
    console.log(`Kinocast streaming API listening on http://localhost:${PORT}`);
    console.log(`  Organization: ${LUMOAUTH_ORG_ID || '(not set — see .env.example)'}`);
    console.log(`  Back-channel logout endpoint: POST http://localhost:${PORT}/auth/backchannel-logout`);
  });
}
