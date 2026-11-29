// OIDC Back-Channel Logout 1.0 verifier, device session registry, and live SSE
// broadcaster for Kinocast's Express streaming API.
//
// Specification: https://openid.net/specs/openid-connect-backchannel-1_0.html
// LumoAuth docs: https://docs.lumoauth.dev/oauth/logout

import crypto from 'node:crypto';
import { jwtVerify } from 'jose';

export const BACKCHANNEL_LOGOUT_EVENT = 'http://schemas.openid.net/event/backchannel-logout';

const MAX_REPLAY_CACHE = 500;
const TICKET_TTL_MS = 10 * 60 * 1000;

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
 */
export async function verifyLogoutToken(logoutToken, { jwks, issuer, audience, seenJtis }) {
  if (typeof logoutToken !== 'string' || logoutToken.trim() === '') {
    throw new Error('Missing logout_token parameter.');
  }

  const { payload, protectedHeader } = await jwtVerify(logoutToken, jwks, {
    issuer,
    audience,
    typ: 'logout+jwt',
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
  if (jti && seenJtis) {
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
 * In-memory TV device session registry + SSE fan-out hub.
 * Tracks connected TVs, revoked sessions, short-lived SSE tickets, and recent
 * back-channel logout events so TVs sign out immediately without waiting for
 * access token expiry.
 */
export function createDeviceSessionStore() {
  /** @type {Map<string, any>} */
  const devices = new Map();
  /** @type {Map<string, Set<import('express').Response>>} */
  const sseStreams = new Map();
  /** @type {Map<string, { deviceId: string, sub: string, expiresAt: number }>} */
  const sseTickets = new Map();
  /** @type {Set<string>} */
  const revokedDeviceIds = new Set();
  /** @type {Set<string>} */
  const revokedSids = new Set();
  /** @type {Map<string, number>} userId -> unix seconds before which tokens are rejected */
  const revokedUsersBefore = new Map();
  /** @type {Set<string>} */
  const seenJtis = new Set();
  /** @type {Array<any>} */
  const logoutLog = [];

  function recordEvent(entry) {
    logoutLog.unshift(entry);
    if (logoutLog.length > 30) logoutLog.length = 30;
  }

  function pruneTickets() {
    const now = Date.now();
    for (const [ticket, info] of sseTickets.entries()) {
      if (info.expiresAt <= now) sseTickets.delete(ticket);
    }
  }

  /** Registers or refreshes a signed-in TV and issues an opaque SSE ticket. */
  function registerDevice({ deviceId, deviceName, sub, email, name, sid, clientId, tokenIat }) {
    const id = (deviceId || `tv-${crypto.randomBytes(4).toString('hex')}`).trim();
    const nowIso = new Date().toISOString();
    revokedDeviceIds.delete(id);

    const existing = devices.get(id);
    const device = {
      deviceId: id,
      deviceName: deviceName || existing?.deviceName || 'Living Room TV',
      sub,
      email: email || existing?.email || null,
      name: name || existing?.name || null,
      sid: sid || null,
      clientId: clientId || existing?.clientId || null,
      connectedAt: existing?.connectedAt || nowIso,
      lastSeenAt: nowIso,
      tokenIat: tokenIat ?? existing?.tokenIat ?? Math.floor(Date.now() / 1000),
      activeProfileId: existing?.activeProfileId || null,
      status: 'active',
    };
    devices.set(id, device);

    pruneTickets();
    const streamTicket = crypto.randomBytes(24).toString('base64url');
    sseTickets.set(streamTicket, {
      deviceId: id,
      sub,
      expiresAt: Date.now() + TICKET_TTL_MS,
    });

    return { device, streamTicket };
  }

  function updateDeviceProfile(deviceId, profileId) {
    const dev = devices.get(deviceId);
    if (!dev) return;
    dev.activeProfileId = profileId;
    dev.lastSeenAt = new Date().toISOString();
  }

  /**
   * Returns whether a viewer's token or device has been invalidated by a
   * back-channel logout or remote device removal.
   */
  function isSessionRevoked({ deviceId, sub, sid, iat }) {
    if (deviceId && revokedDeviceIds.has(deviceId)) {
      return { revoked: true, reason: 'device_removed' };
    }
    if (sid && revokedSids.has(sid)) {
      return { revoked: true, reason: 'session_ended' };
    }
    if (sub && revokedUsersBefore.has(sub)) {
      const cutoff = revokedUsersBefore.get(sub);
      // Reject any token minted at or before the logout timestamp (or without iat).
      if (!iat || iat <= cutoff) {
        return { revoked: true, reason: 'backchannel_logout' };
      }
    }
    return { revoked: false, reason: null };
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
    // Tickets are single-use on connect to keep replay windows narrow.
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

  /**
   * Ends matching TV sessions after a verified OIDC Back-Channel Logout token
   * arrives, then broadcasts `event: logout` over SSE to sign the TV out live.
   */
  function invalidateByLogoutToken({ sub, sid, jti, iss, aud, reason = 'backchannel_logout' }) {
    const cutoffSeconds = Math.floor(Date.now() / 1000);
    if (sid) revokedSids.add(sid);
    // Device-flow tokens carry `sub` without a browser `sid`, so recording the
    // cutoff for `sub` guarantees immediate rejection of pre-logout TV tokens.
    if (sub) revokedUsersBefore.set(sub, cutoffSeconds);

    const affectedDevices = [];
    let pushedStreams = 0;

    for (const [deviceId, dev] of devices.entries()) {
      const matchesSid = Boolean(sid && dev.sid && dev.sid === sid);
      const matchesSub = Boolean(sub && dev.sub === sub && (!sid || !dev.sid));
      if (!matchesSid && !matchesSub) continue;

      dev.status = 'revoked';
      dev.revokedAt = new Date().toISOString();
      dev.revokedReason = reason;
      revokedDeviceIds.add(deviceId);
      affectedDevices.push(deviceId);

      pushedStreams += sendSse(deviceId, 'logout', {
        reason,
        deviceId,
        sub,
        sid,
        jti,
        receivedAt: dev.revokedAt,
        message: 'Your session ended via OIDC Back-Channel Logout. Sign in again to watch.',
        docsHref: 'https://docs.lumoauth.dev/oauth/logout',
      });
    }

    const event = {
      id: jti || crypto.randomUUID(),
      type: 'backchannel_logout',
      sub,
      sid,
      iss,
      aud,
      affectedDevices,
      pushedStreams,
      receivedAt: new Date().toISOString(),
    };
    recordEvent(event);
    return event;
  }

  /** Invalidates a single connected TV initiated by the household owner. */
  function invalidateDevice({ deviceId, reason = 'owner_removed_device', actorEmail = null }) {
    const dev = devices.get(deviceId);
    const revokedAt = new Date().toISOString();
    revokedDeviceIds.add(deviceId);

    if (dev) {
      dev.status = 'revoked';
      dev.revokedAt = revokedAt;
      dev.revokedReason = reason;
      if (dev.sub) {
        revokedUsersBefore.set(dev.sub, Math.floor(Date.now() / 1000));
      }
    }

    const pushedStreams = sendSse(deviceId, 'logout', {
      reason,
      deviceId,
      sub: dev?.sub || null,
      receivedAt: revokedAt,
      message: actorEmail
        ? `Removed by ${actorEmail}. This TV has been signed out.`
        : 'This TV was removed from the household and signed out.',
      docsHref: 'https://docs.lumoauth.dev/user-guide/user-management/sessions',
    });

    const event = {
      id: crypto.randomUUID(),
      type: 'device_removed',
      deviceId,
      sub: dev?.sub || null,
      actorEmail,
      affectedDevices: [deviceId],
      pushedStreams,
      receivedAt: revokedAt,
    };
    recordEvent(event);
    return { device: dev || null, event };
  }

  function listDevices() {
    return Array.from(devices.values()).map((d) => ({
      ...d,
      liveSseConnections: sseStreams.get(d.deviceId)?.size ?? 0,
    }));
  }

  return {
    seenJtis,
    registerDevice,
    updateDeviceProfile,
    isSessionRevoked,
    attachSseClient,
    invalidateByLogoutToken,
    invalidateDevice,
    listDevices,
    getDevice: (deviceId) => devices.get(deviceId) || null,
    getLogoutEvents: () => [...logoutLog],
  };
}

/**
 * Express handler for `POST /auth/backchannel-logout`.
 * Accepts `application/x-www-form-urlencoded` with `logout_token`, verifies the
 * signed JWT against LumoAuth's organization JWKS, invalidates matching TV
 * sessions, pushes SSE logout events, and answers 200 with `Cache-Control: no-store`.
 */
export function createBackchannelLogoutHandler({
  getOidcContext,
  clientId,
  sessionStore,
  onLog,
}) {
  return async function handleBackchannelLogout(req, res) {
    res.set('Cache-Control', 'no-store');
    const started = Date.now();
    const rawToken = typeof req.body?.logout_token === 'string' ? req.body.logout_token : '';

    if (!clientId) {
      res.status(503).json({
        error: 'server_not_configured',
        error_description: 'LUMOAUTH_CLIENT_ID is required to verify logout token audience.',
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
        seenJtis: sessionStore.seenJtis,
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

    const event = sessionStore.invalidateByLogoutToken({
      sub: verified.claims.sub,
      sid: verified.claims.sid,
      jti: verified.claims.jti,
      iss: verified.claims.iss,
      aud: verified.claims.aud,
      reason: 'backchannel_logout',
    });

    // Log decoded claims only — never log the raw JWT string.
    onLog?.('backchannel_logout.accepted', {
      method: 'POST',
      url: '/auth/backchannel-logout',
      status: 200,
      elapsedMs: Date.now() - started,
      header: verified.header,
      sub: verified.claims.sub,
      sid: verified.claims.sid,
      jti: verified.claims.jti,
      affectedDevices: event.affectedDevices,
      pushedStreams: event.pushedStreams,
      docs: 'https://docs.lumoauth.dev/oauth/logout',
    });

    res.status(200).json({
      status: 'ok',
      affectedDevices: event.affectedDevices.length,
      pushedStreams: event.pushedStreams,
    });
  };
}
