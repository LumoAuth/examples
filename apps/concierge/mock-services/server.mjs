#!/usr/bin/env node
/**
 * Local sample outside services for Concierge (zero external dependencies):
 *   1. Northwind Calendar API + OAuth 2.0 server (default port 4103)
 *   2. Globex Travel API + OAuth 2.0 server (default port 4104)
 *
 * Each service implements Authorization Code + PKCE (S256), refresh-token
 * rotation, and RFC 7009 token revocation so LumoAuth's Token Vault can link
 * accounts, refresh access tokens, and revoke credentials on unlink.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import http from 'node:http';

const CALENDAR_PORT = Number(process.env.CALENDAR_PORT || 4103);
const TRAVEL_PORT = Number(process.env.TRAVEL_PORT || 4104);

const CALENDAR_CLIENT = {
  clientId: process.env.CALENDAR_OAUTH_CLIENT_ID || 'northwind-calendar-client',
  clientSecret: process.env.CALENDAR_OAUTH_CLIENT_SECRET || 'northwind-calendar-secret',
};

const TRAVEL_CLIENT = {
  clientId: process.env.TRAVEL_OAUTH_CLIENT_ID || 'globex-travel-client',
  clientSecret: process.env.TRAVEL_OAUTH_CLIENT_SECRET || 'globex-travel-secret',
};

const ACCESS_TOKEN_TTL_SECONDS = 900; // 15 minutes

/** Sample flights served by Globex Travel. */
const FLIGHTS = [
  {
    id: 'FLT-TP204',
    flightNumber: 'TP-204',
    carrier: 'Atlantic Air',
    origin: 'BOS',
    destination: 'LIS',
    destinationCity: 'Lisbon',
    day: 'Friday',
    date: '2026-12-04',
    departureTime: '14:15',
    arrivalTime: '20:30',
    stops: 0,
    cabin: 'Economy Flex',
    priceUsd: 640,
  },
  {
    id: 'FLT-NA812',
    flightNumber: 'NA-812',
    carrier: 'Northwind Air',
    origin: 'BOS',
    destination: 'LIS',
    destinationCity: 'Lisbon',
    day: 'Friday',
    date: '2026-12-04',
    departureTime: '15:40',
    arrivalTime: '23:10',
    stops: 1,
    cabin: 'Economy',
    priceUsd: 590,
  },
  {
    id: 'FLT-AC441',
    flightNumber: 'AC-441',
    carrier: 'Alpine Jet',
    origin: 'BOS',
    destination: 'ZRH',
    destinationCity: 'Zurich',
    day: 'Friday',
    date: '2026-12-04',
    departureTime: '17:55',
    arrivalTime: '07:20+1',
    stops: 0,
    cabin: 'Business Class',
    priceUsd: 1280,
  },
];

/** Initial calendar events in Northwind Calendar (mutated when flights are added). */
const initialCalendarEvents = () => [
  {
    id: 'evt_standup',
    title: 'Northwind product standup',
    day: 'Friday',
    date: '2026-12-04',
    startTime: '09:30',
    endTime: '10:00',
    location: 'Room 3B / Video',
    owner: 'jordan@northwind-labs.example',
  },
  {
    id: 'evt_design_review',
    title: 'Q1 design review with Maya Chen',
    day: 'Friday',
    date: '2026-12-04',
    startTime: '11:00',
    endTime: '12:00',
    location: 'Northwind HQ',
    owner: 'jordan@northwind-labs.example',
  },
];

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a || ''), 'utf8');
  const right = Buffer.from(String(b || ''), 'utf8');
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

function sha256Base64Url(input) {
  return createHash('sha256').update(input).digest('base64url');
}

function sendJson(res, status, data, extraHeaders = {}) {
  const payload = JSON.stringify(data, null, 2);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(payload);
}

function sendHtml(res, status, html) {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Frame-Options': 'DENY',
  });
  res.end(html);
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

function extractClientCredentials(req, params) {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Basic ')) {
    const decoded = Buffer.from(auth.slice(6), 'base64').toString('utf8');
    const sep = decoded.indexOf(':');
    if (sep !== -1) {
      return {
        clientId: decodeURIComponent(decoded.slice(0, sep)),
        clientSecret: decodeURIComponent(decoded.slice(sep + 1)),
      };
    }
  }
  return {
    clientId: params.get('client_id') || '',
    clientSecret: params.get('client_secret') || '',
  };
}

/**
 * Creates a self-contained OAuth 2.0 + REST API HTTP server for one sample provider.
 */
function createProviderServer({
  serviceId,
  brandName,
  accentColor,
  client,
  defaultScopes,
  handleApiRequest,
}) {
  const authCodes = new Map();
  const accessTokens = new Map();
  const refreshTokens = new Map();

  function issueTokenPair({ subject, scopes }) {
    const accessToken = `${serviceId}_at_${randomBytes(24).toString('base64url')}`;
    const refreshToken = `${serviceId}_rt_${randomBytes(24).toString('base64url')}`;
    const expiresAt = Date.now() + ACCESS_TOKEN_TTL_SECONDS * 1000;
    accessTokens.set(accessToken, { subject, scopes, expiresAt, refreshToken });
    refreshTokens.set(refreshToken, { subject, scopes, accessToken });
    return {
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: ACCESS_TOKEN_TTL_SECONDS,
      refresh_token: refreshToken,
      scope: scopes.join(' '),
    };
  }

  function verifyBearer(req, requiredScope) {
    const auth = req.headers.authorization || '';
    if (!auth.startsWith('Bearer ')) {
      return { ok: false, status: 401, error: 'missing_token', description: 'Bearer access token required.' };
    }
    const raw = auth.slice(7).trim();
    const record = accessTokens.get(raw);
    if (!record) {
      return { ok: false, status: 401, error: 'invalid_token', description: 'Access token is unknown or revoked.' };
    }
    if (Date.now() >= record.expiresAt) {
      accessTokens.delete(raw);
      return { ok: false, status: 401, error: 'expired_token', description: 'Access token has expired.' };
    }
    if (requiredScope && !record.scopes.includes(requiredScope)) {
      return {
        ok: false,
        status: 403,
        error: 'insufficient_scope',
        description: `Missing required scope: ${requiredScope}`,
      };
    }
    return { ok: true, token: record };
  }

  function renderConsentPage(query) {
    const scopes = (query.get('scope') || defaultScopes.join(' ')).split(/\s+/).filter(Boolean);
    const hidden = [
      'client_id',
      'redirect_uri',
      'response_type',
      'scope',
      'state',
      'code_challenge',
      'code_challenge_method',
    ]
      .map((k) => `<input type="hidden" name="${k}" value="${escapeHtml(query.get(k) || '')}" />`)
      .join('\n');

    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Authorize ${escapeHtml(brandName)}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #0f172a; color: #e2e8f0; display: grid; place-items: center; min-height: 100vh; margin: 0; padding: 16px; }
    .card { width: 100%; max-width: 420px; background: #1e293b; border: 1px solid #334155; border-radius: 16px; padding: 24px; box-shadow: 0 18px 40px rgba(0,0,0,0.35); }
    .badge { display: inline-block; padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 600; background: ${accentColor}22; color: ${accentColor}; border: 1px solid ${accentColor}66; }
    h1 { font-size: 20px; margin: 12px 0 6px; }
    p { font-size: 14px; color: #cbd5e1; line-height: 1.5; }
    ul { padding-left: 18px; margin: 12px 0 18px; font-size: 14px; }
    li { margin-bottom: 6px; }
    code { background: #0f172a; padding: 2px 6px; border-radius: 6px; font-size: 12px; }
    label { display: block; font-size: 13px; color: #cbd5e1; margin-bottom: 6px; }
    input[type="email"] { width: 100%; box-sizing: border-box; padding: 10px 12px; border-radius: 10px; border: 1px solid #475569; background: #0f172a; color: #f8fafc; margin-bottom: 16px; }
    .actions { display: flex; gap: 10px; }
    button { flex: 1; padding: 11px 14px; border-radius: 10px; font-weight: 600; font-size: 14px; cursor: pointer; border: 0; }
    .allow { background: ${accentColor}; color: #0f172a; }
    .deny { background: #334155; color: #e2e8f0; }
  </style>
</head>
<body>
  <main class="card">
    <span class="badge">Sample outside OAuth 2.0 service</span>
    <h1>Link ${escapeHtml(brandName)}</h1>
    <p><strong>LumoAuth Token Vault</strong> (client <code>${escapeHtml(query.get('client_id') || client.clientId)}</code>) asks to store an encrypted token for this account:</p>
    <ul>
      ${scopes.map((s) => `<li><code>${escapeHtml(s)}</code></li>`).join('')}
    </ul>
    <form method="post" action="/oauth/authorize">
      ${hidden}
      <label for="subject">Account email at ${escapeHtml(brandName)}</label>
      <input id="subject" name="subject" type="email" required value="jordan@northwind-labs.example" />
      <div class="actions">
        <button class="deny" type="submit" name="decision" value="deny">Deny</button>
        <button class="allow" type="submit" name="decision" value="allow">Allow access</button>
      </div>
    </form>
  </main>
</body>
</html>`;
  }

  return http.createServer(async (req, res) => {
    const parsedUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = parsedUrl.pathname;

    // Health check and OAuth discovery summary
    if (req.method === 'GET' && pathname === '/healthz') {
      return sendJson(res, 200, {
        status: 'ok',
        service: serviceId,
        name: brandName,
        oauth: {
          authorization_endpoint: '/oauth/authorize',
          token_endpoint: '/oauth/token',
          revocation_endpoint: '/oauth/revoke',
          client_id: client.clientId,
          scopes_supported: defaultScopes,
        },
        active_tokens: accessTokens.size,
      });
    }

    // OAuth 2.0 Authorization Endpoint (GET renders consent UI)
    if (req.method === 'GET' && pathname === '/oauth/authorize') {
      const clientId = parsedUrl.searchParams.get('client_id');
      const redirectUri = parsedUrl.searchParams.get('redirect_uri');
      if (!clientId || !safeEqual(clientId, client.clientId)) {
        return sendJson(res, 400, {
          error: 'unauthorized_client',
          error_description: `Unknown client_id. Expected "${client.clientId}".`,
        });
      }
      if (!redirectUri) {
        return sendJson(res, 400, { error: 'invalid_request', error_description: 'Missing redirect_uri.' });
      }
      return sendHtml(res, 200, renderConsentPage(parsedUrl.searchParams));
    }

    // OAuth 2.0 Authorization Endpoint (POST processes Approve / Deny)
    if (req.method === 'POST' && pathname === '/oauth/authorize') {
      const form = new URLSearchParams(await readBody(req));
      const redirectUri = form.get('redirect_uri') || '';
      const state = form.get('state') || '';
      const decision = form.get('decision') || 'deny';
      if (!redirectUri) {
        return sendJson(res, 400, { error: 'invalid_request', error_description: 'Missing redirect_uri.' });
      }
      const target = new URL(redirectUri);
      if (state) target.searchParams.set('state', state);

      if (decision !== 'allow') {
        target.searchParams.set('error', 'access_denied');
        target.searchParams.set('error_description', 'The person declined the consent request.');
        res.writeHead(302, { Location: target.toString() });
        return res.end();
      }

      const code = `${serviceId}_code_${randomBytes(18).toString('base64url')}`;
      const scopes = (form.get('scope') || defaultScopes.join(' ')).split(/\s+/).filter(Boolean);
      authCodes.set(code, {
        clientId: form.get('client_id') || client.clientId,
        redirectUri,
        subject: form.get('subject') || 'jordan@northwind-labs.example',
        scopes,
        codeChallenge: form.get('code_challenge') || '',
        codeChallengeMethod: form.get('code_challenge_method') || '',
        expiresAt: Date.now() + 5 * 60 * 1000,
      });

      target.searchParams.set('code', code);
      res.writeHead(302, { Location: target.toString() });
      return res.end();
    }

    // OAuth 2.0 Token Endpoint (authorization_code + refresh_token)
    if (req.method === 'POST' && pathname === '/oauth/token') {
      const raw = await readBody(req);
      const params = new URLSearchParams(raw);
      const creds = extractClientCredentials(req, params);
      if (!safeEqual(creds.clientId, client.clientId) || !safeEqual(creds.clientSecret, client.clientSecret)) {
        return sendJson(res, 401, {
          error: 'invalid_client',
          error_description: 'Invalid OAuth client credentials.',
        });
      }

      const grantType = params.get('grant_type');
      if (grantType === 'authorization_code') {
        const code = params.get('code') || '';
        const record = authCodes.get(code);
        authCodes.delete(code);
        if (!record || Date.now() > record.expiresAt) {
          return sendJson(res, 400, {
            error: 'invalid_grant',
            error_description: 'Authorization code is invalid or expired.',
          });
        }
        const redirectUri = params.get('redirect_uri') || '';
        if (redirectUri && redirectUri !== record.redirectUri) {
          return sendJson(res, 400, {
            error: 'invalid_grant',
            error_description: 'redirect_uri does not match the authorization request.',
          });
        }
        if (record.codeChallenge) {
          const verifier = params.get('code_verifier') || '';
          const computed =
            record.codeChallengeMethod === 'S256' ? sha256Base64Url(verifier) : verifier;
          if (!verifier || !safeEqual(computed, record.codeChallenge)) {
            return sendJson(res, 400, {
              error: 'invalid_grant',
              error_description: 'PKCE code_verifier mismatch.',
            });
          }
        }
        return sendJson(res, 200, issueTokenPair(record));
      }

      if (grantType === 'refresh_token') {
        const token = params.get('refresh_token') || '';
        const existing = refreshTokens.get(token);
        if (!existing) {
          return sendJson(res, 400, {
            error: 'invalid_grant',
            error_description: 'Refresh token is unknown or revoked.',
          });
        }
        // Rotate refresh token on use and revoke previous access token.
        refreshTokens.delete(token);
        accessTokens.delete(existing.accessToken);
        return sendJson(res, 200, issueTokenPair(existing));
      }

      return sendJson(res, 400, {
        error: 'unsupported_grant_type',
        error_description: `Grant "${grantType || ''}" is not supported.`,
      });
    }

    // RFC 7009 Token Revocation Endpoint (called by LumoAuth Token Vault on unlink)
    if (req.method === 'POST' && pathname === '/oauth/revoke') {
      const params = new URLSearchParams(await readBody(req));
      const creds = extractClientCredentials(req, params);
      if (!safeEqual(creds.clientId, client.clientId) || !safeEqual(creds.clientSecret, client.clientSecret)) {
        return sendJson(res, 401, { error: 'invalid_client' });
      }
      const token = params.get('token') || '';
      if (accessTokens.has(token)) {
        const entry = accessTokens.get(token);
        accessTokens.delete(token);
        if (entry?.refreshToken) refreshTokens.delete(entry.refreshToken);
      } else if (refreshTokens.has(token)) {
        const entry = refreshTokens.get(token);
        refreshTokens.delete(token);
        if (entry?.accessToken) accessTokens.delete(entry.accessToken);
      }
      res.writeHead(200);
      return res.end();
    }

    // Protected resource API routes
    return handleApiRequest({ req, res, parsedUrl, pathname, verifyBearer, readBody, sendJson });
  });
}

// -----------------------------------------------------------------------------
// 1. Northwind Calendar API (port 4103)
// -----------------------------------------------------------------------------
const calendarEvents = initialCalendarEvents();

const calendarServer = createProviderServer({
  serviceId: 'nwcal',
  brandName: 'Northwind Calendar',
  accentColor: '#38bdf8',
  client: CALENDAR_CLIENT,
  defaultScopes: ['calendar:read', 'calendar:write'],
  async handleApiRequest({ req, res, parsedUrl, pathname, verifyBearer, readBody, sendJson }) {
    if (req.method === 'GET' && pathname === '/v1/events') {
      const auth = verifyBearer(req, 'calendar:read');
      if (!auth.ok) return sendJson(res, auth.status, { error: auth.error, message: auth.description });
      const day = parsedUrl.searchParams.get('day');
      const items = day
        ? calendarEvents.filter((e) => e.day.toLowerCase() === day.toLowerCase())
        : calendarEvents;
      return sendJson(res, 200, {
        account: auth.token.subject,
        provider: 'Northwind Calendar',
        events: items,
      });
    }

    if (req.method === 'POST' && pathname === '/v1/events') {
      const auth = verifyBearer(req, 'calendar:write');
      if (!auth.ok) return sendJson(res, auth.status, { error: auth.error, message: auth.description });
      let body;
      try {
        body = JSON.parse((await readBody(req)) || '{}');
      } catch {
        return sendJson(res, 400, { error: 'invalid_json', message: 'Body must be JSON.' });
      }
      if (!body.title) {
        return sendJson(res, 422, { error: 'validation_error', message: 'title is required.' });
      }
      const created = {
        id: `evt_${randomBytes(6).toString('hex')}`,
        title: String(body.title),
        day: String(body.day || 'Friday'),
        date: String(body.date || '2026-12-04'),
        startTime: String(body.startTime || '14:15'),
        endTime: String(body.endTime || '20:30'),
        location: String(body.location || 'BOS -> LIS'),
        notes: body.notes ? String(body.notes) : undefined,
        owner: auth.token.subject,
      };
      calendarEvents.push(created);
      return sendJson(res, 201, { event: created });
    }

    return sendJson(res, 404, { error: 'not_found', message: `No Calendar route for ${req.method} ${pathname}` });
  },
});

// -----------------------------------------------------------------------------
// 2. Globex Travel API (port 4104)
// -----------------------------------------------------------------------------
const bookings = [];

const travelServer = createProviderServer({
  serviceId: 'gtravel',
  brandName: 'Globex Travel',
  accentColor: '#34d399',
  client: TRAVEL_CLIENT,
  defaultScopes: ['travel:search', 'travel:book'],
  async handleApiRequest({ req, res, parsedUrl, pathname, verifyBearer, readBody, sendJson }) {
    if (req.method === 'GET' && pathname === '/v1/flights') {
      const auth = verifyBearer(req, 'travel:search');
      if (!auth.ok) return sendJson(res, auth.status, { error: auth.error, message: auth.description });
      const destination = (parsedUrl.searchParams.get('destination') || '').trim().toLowerCase();
      const day = (parsedUrl.searchParams.get('day') || '').trim().toLowerCase();
      const matching = FLIGHTS.filter((f) => {
        const destOk =
          !destination ||
          f.destination.toLowerCase() === destination ||
          f.destinationCity.toLowerCase().includes(destination);
        const dayOk = !day || f.day.toLowerCase() === day;
        return destOk && dayOk;
      });
      return sendJson(res, 200, {
        account: auth.token.subject,
        provider: 'Globex Travel',
        flights: matching,
      });
    }

    if (req.method === 'GET' && pathname === '/v1/bookings') {
      const auth = verifyBearer(req, 'travel:search');
      if (!auth.ok) return sendJson(res, auth.status, { error: auth.error, message: auth.description });
      return sendJson(res, 200, { account: auth.token.subject, bookings });
    }

    if (req.method === 'POST' && pathname === '/v1/bookings') {
      const auth = verifyBearer(req, 'travel:book');
      if (!auth.ok) return sendJson(res, auth.status, { error: auth.error, message: auth.description });
      let body;
      try {
        body = JSON.parse((await readBody(req)) || '{}');
      } catch {
        return sendJson(res, 400, { error: 'invalid_json', message: 'Body must be JSON.' });
      }
      const flight = FLIGHTS.find((f) => f.id === body.flightId || f.flightNumber === body.flightId);
      if (!flight) {
        return sendJson(res, 404, { error: 'flight_not_found', message: `Unknown flight "${body.flightId}".` });
      }
      const booking = {
        bookingId: `BKG-${randomBytes(3).toString('hex').toUpperCase()}`,
        pnr: `GX${randomBytes(2).toString('hex').toUpperCase()}`,
        status: 'confirmed',
        flight,
        priceUsd: flight.priceUsd,
        passenger: auth.token.subject,
        approvalToken: body.approvalToken ? String(body.approvalToken).slice(0, 12) + '...' : null,
        createdAt: new Date().toISOString(),
      };
      bookings.push(booking);
      return sendJson(res, 201, { booking });
    }

    return sendJson(res, 404, { error: 'not_found', message: `No Travel route for ${req.method} ${pathname}` });
  },
});

calendarServer.listen(CALENDAR_PORT, () => {
  console.log(`[calendar] Northwind Calendar OAuth + API listening on http://localhost:${CALENDAR_PORT}`);
});

travelServer.listen(TRAVEL_PORT, () => {
  console.log(`[travel]   Globex Travel OAuth + API listening on http://localhost:${TRAVEL_PORT}`);
});

function shutdown() {
  calendarServer.close();
  travelServer.close();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
