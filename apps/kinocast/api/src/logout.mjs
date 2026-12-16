// OIDC Back-Channel Logout 1.0 verifier, TV registry, and live SSE broadcaster
// for Kinocast's Express streaming API.
//
// LumoAuth sends a logout token to the applications that took part in a browser
// sign-in. The phone page (household.mjs) is such an application. A TV is not:
// the device grant has no browser session of the TV behind it. So a logout
// token ends the phone page at once, and makes the API ask LumoAuth whether the
// tokens of that person's TVs still work.
//
// Specification: https://openid.net/specs/openid-connect-backchannel-1_0.html
// LumoAuth docs: https://docs.lumoauth.dev/oauth/logout

import crypto from 'node:crypto';
import { jwtVerify } from 'jose';

export const BACKCHANNEL_LOGOUT_EVENT = 'http://schemas.openid.net/event/backchannel-logout';

const MAX_REPLAY_CACHE = 500;
const TICKET_TTL_MS = 60 * 1000;

/**
 * Verifies an OIDC Back-Channel Logout 1.0 JWT against the organization's JWKS.
 *
 * Enforces every requirement of OIDC Back-Channel Logout 1.0 §2.4 & §2.6:
 *   - Valid cryptographic signature from the organization's `jwks_uri`
 *   - Header `typ` is `logout+jwt`
 *   - `iss` matches the organization's OIDC Discovery `issuer`
 *   - `aud` matches this application's `clientId`
 *   - `events` contains `http://schemas.openid.net/event/backchannel-logout`
 *   - `nonce` claim MUST NOT be present
 *   - At least one of `sid` or `sub` is present
 *   - `jti` is present and was not seen before
 */
export async function verifyLogoutToken(logoutToken, { jwks, issuer, audience, seenJtis }) {
  if (typeof logoutToken !== 'string' || logoutToken.trim() === '') {
    throw new Error('Missing logout_token parameter.');
  }

  const { payload, protectedHeader } = await jwtVerify(logoutToken, jwks, {
    issuer,
    audience,
    typ: 'logout+jwt',
    requiredClaims: ['iat', 'exp'],
  });

  const events = payload.events;
  const hasLogoutEvent =
    typeof events === 'object' &&
    events !== null &&
    !Array.isArray(events) &&
    Object.prototype.hasOwnProperty.call(events, BACKCHANNEL_LOGOUT_EVENT) &&
    typeof events[BACKCHANNEL_LOGOUT_EVENT] === 'object' &&
    events[BACKCHANNEL_LOGOUT_EVENT] !== null;

  if (!hasLogoutEvent) {
    throw new Error('Missing backchannel-logout event claim.');
  }
  if (payload.nonce !== undefined) {
    throw new Error('Logout token must not contain a nonce claim.');
  }
  const sub = typeof payload.sub === 'string' && payload.sub.length > 0 ? payload.sub : null;
  const sid = typeof payload.sid === 'string' && payload.sid.length > 0 ? payload.sid : null;
  if (!sub && !sid) {
    throw new Error('Logout token must contain a sub or sid claim.');
  }

  const jti = typeof payload.jti === 'string' && payload.jti.length > 0 ? payload.jti : null;
  if (!jti) {
    throw new Error('Logout token must contain a jti claim.');
  }
  if (seenJtis) {
    if (seenJtis.has(jti)) {
      throw new Error('Replayed logout token jti.');
    }
    seenJtis.add(jti);
    if (seenJtis.size > MAX_REPLAY_CACHE) {
      const oldest = seenJtis.values().next().value;
      if (oldest) seenJtis.delete(oldest);
    }
  }

  return {
    header: {
      alg: protectedHeader.alg,
      typ: protectedHeader.typ,
      kid: protectedHeader.kid,
    },
    claims: {
      iss: payload.iss,
      aud: payload.aud,
      sub,
      sid,
      jti,
      iat: payload.iat ?? null,
      exp: payload.exp ?? null,
      events: payload.events,
    },
  };
}

/**
 * In-memory registry of signed-in TVs, with one live SSE stream for each TV.
 * Restarting the API empties it; every TV registers again when its stream
 * reconnects. Use a shared store when you run more than one API process.
 */
export function createDeviceSessionStore() {
  /** @type {Map<string, any>} deviceId -> TV */
  const devices = new Map();
  /** @type {Map<string, string>} deviceId -> access token of the TV; never leaves this module's callers */
  const deviceTokens = new Map();
  /** @type {Map<string, Set<import('express').Response>>} */
  const sseStreams = new Map();
  /** @type {Map<string, { deviceId: string, expiresAt: number }>} */
  const sseTickets = new Map();
  /** @type {Map<string, number>} user ID -> tokens issued at or before this second are refused */
  const revokedUsersBefore = new Map();
  /** @type {Set<string>} */
  const seenJtis = new Set();

  function pruneTickets() {
    const now = Date.now();
    for (const [ticket, info] of sseTickets.entries()) {
      if (info.expiresAt <= now) sseTickets.delete(ticket);
    }
  }

  function liveStreams(deviceId) {
    return sseStreams.get(deviceId)?.size ?? 0;
  }

  /**
   * Registers or refreshes a signed-in TV and issues a single-use SSE ticket.
   * Returns null when the device ID belongs to a connected TV of someone else.
   */
  function registerDevice({ deviceId, deviceName, sub, email, name, clientId, tokenIat, tokenExp, accessToken }) {
    const id = (deviceId || `tv-${crypto.randomUUID()}`).trim();
    const nowIso = new Date().toISOString();
    const existing = devices.get(id);
    if (existing && existing.sub !== sub && existing.status === 'active' && liveStreams(id) > 0) {
      return null;
    }
    const same = existing?.sub === sub && existing.status === 'active' ? existing : null;

    const device = {
      deviceId: id,
      deviceName: deviceName || 'Living Room TV',
      sub,
      email: email || null,
      name: name || null,
      clientId: clientId || null,
      connectedAt: same?.connectedAt || nowIso,
      lastSeenAt: nowIso,
      tokenIat: tokenIat ?? Math.floor(Date.now() / 1000),
      tokenExp: tokenExp ?? null,
      activeProfileId: same?.activeProfileId || null,
      status: 'active',
    };
    devices.set(id, device);
    if (accessToken) deviceTokens.set(id, accessToken);

    pruneTickets();
    const streamTicket = crypto.randomBytes(24).toString('base64url');
    sseTickets.set(streamTicket, { deviceId: id, expiresAt: Date.now() + TICKET_TTL_MS });

    return { device, streamTicket };
  }

  function updateDeviceProfile(deviceId, sub, profileId) {
    const dev = devices.get(deviceId);
    if (!dev || dev.sub !== sub) return;
    dev.activeProfileId = profileId;
    dev.lastSeenAt = new Date().toISOString();
  }

  /** True when the token was issued before the person's TVs were signed out. */
  function isTokenRevoked({ sub, iat }) {
    const cutoff = revokedUsersBefore.get(sub);
    return cutoff !== undefined && (!iat || iat <= cutoff);
  }

  /** Sends a formatted Server-Sent Event to every active stream for `deviceId`. */
  function sendSse(deviceId, eventName, payload) {
    const set = sseStreams.get(deviceId);
    if (!set || set.size === 0) return 0;
    const frame = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
    let delivered = 0;
    for (const res of set) {
      try {
        res.write(frame);
        delivered += 1;
      } catch {
        set.delete(res);
      }
    }
    return delivered;
  }

  /** Attaches an Express SSE response stream after validating its one-time ticket. */
  function attachSseClient({ deviceId, ticket, res }) {
    pruneTickets();
    const record = sseTickets.get(ticket);
    if (!record || record.deviceId !== deviceId) {
      return { ok: false, error: 'invalid_or_expired_stream_ticket' };
    }
    // Single use: a ticket that leaks from an address bar or a log opens nothing.
    sseTickets.delete(ticket);

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    if (!sseStreams.has(deviceId)) sseStreams.set(deviceId, new Set());
    sseStreams.get(deviceId).add(res);

    const device = devices.get(deviceId);
    res.write(
      `event: connected\ndata: ${JSON.stringify({
        deviceId,
        deviceName: device?.deviceName || 'Living Room TV',
        connectedAt: new Date().toISOString(),
      })}\n\n`,
    );

    const heartbeat = setInterval(() => {
      try {
        res.write(`: keepalive ${Date.now()}\n\n`);
      } catch {
        clearInterval(heartbeat);
      }
    }, 25_000);

    res.on('close', () => {
      clearInterval(heartbeat);
      const set = sseStreams.get(deviceId);
      if (set) {
        set.delete(res);
        if (set.size === 0) sseStreams.delete(deviceId);
      }
    });

    return { ok: true };
  }

  /** Marks one TV as signed out and tells it over SSE. */
  function signOutDevice(deviceId, { reason, message, docsHref }) {
    const dev = devices.get(deviceId);
    if (!dev || dev.status !== 'active') return { pushedStreams: 0 };
    dev.status = 'revoked';
    dev.revokedAt = new Date().toISOString();
    dev.revokedReason = reason;
    deviceTokens.delete(deviceId);
    const pushedStreams = sendSse(deviceId, 'logout', {
      reason,
      deviceId,
      receivedAt: dev.revokedAt,
      message,
      docsHref,
    });
    return { pushedStreams };
  }

  /** Refuses every token that the person's TVs hold now. */
  function revokeTokensOf(sub) {
    revokedUsersBefore.set(sub, Math.floor(Date.now() / 1000));
  }

  function listDevices() {
    return Array.from(devices.values()).map((d) => ({
      ...d,
      liveSseConnections: liveStreams(d.deviceId),
    }));
  }

  return {
    seenJtis,
    registerDevice,
    updateDeviceProfile,
    isTokenRevoked,
    attachSseClient,
    signOutDevice,
    revokeTokensOf,
    sendSse,
    liveStreams,
    listDevices,
    getDevice: (deviceId) => devices.get(deviceId) || null,
    forgetDevice: (deviceId) => {
      devices.delete(deviceId);
      deviceTokens.delete(deviceId);
    },
    tokenOf: (deviceId) => deviceTokens.get(deviceId) || null,
  };
}

/**
 * Express handler for `POST /auth/backchannel-logout`.
 * Accepts `application/x-www-form-urlencoded` with `logout_token`, verifies the
 * signed JWT against the organization's JWKS, hands the verified claims to
 * `onVerified`, and answers 200 with `Cache-Control: no-store`.
 */
export function createBackchannelLogoutHandler({ getOidcContext, clientId, seenJtis, onVerified, onLog }) {
  return async function handleBackchannelLogout(req, res) {
    res.set('Cache-Control', 'no-store');
    const started = Date.now();
    const rawToken = typeof req.body?.logout_token === 'string' ? req.body.logout_token : '';

    if (!clientId) {
      res.status(503).json({
        error: 'server_not_configured',
        error_description: 'HOUSEHOLD_CLIENT_ID is required to verify the audience of a logout token.',
      });
      return;
    }

    let oidc;
    try {
      oidc = await getOidcContext();
    } catch (err) {
      onLog?.('backchannel_logout.discovery_failed', {
        status: 503,
        error: err instanceof Error ? err.message : String(err),
      });
      res.status(503).json({ error: 'temporarily_unavailable' });
      return;
    }

    let verified;
    try {
      verified = await verifyLogoutToken(rawToken, {
        jwks: oidc.jwks,
        issuer: oidc.issuer,
        audience: clientId,
        seenJtis,
      });
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'invalid logout token';
      onLog?.('backchannel_logout.rejected', {
        method: 'POST',
        url: '/auth/backchannel-logout',
        status: 400,
        elapsedMs: Date.now() - started,
        reason,
        docs: 'https://docs.lumoauth.dev/oauth/logout',
      });
      res.status(400).json({ error: 'invalid_request', error_description: reason });
      return;
    }

    const result = await onVerified(verified.claims);

    // Log decoded claims only, never the raw JWT.
    onLog?.('backchannel_logout.accepted', {
      method: 'POST',
      url: '/auth/backchannel-logout',
      status: 200,
      elapsedMs: Date.now() - started,
      header: verified.header,
      sub: verified.claims.sub,
      sid: verified.claims.sid,
      jti: verified.claims.jti,
      ...result,
      docs: 'https://docs.lumoauth.dev/oauth/logout',
    });

    res.status(200).json({ status: 'ok' });
  };
}
