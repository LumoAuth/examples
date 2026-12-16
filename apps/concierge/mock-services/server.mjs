#!/usr/bin/env node
/**
 * Local sample outside services for Concierge (zero external dependencies):
 *   1. Northwind Calendar API + OAuth 2.0 server (default port 4103)
 *   2. Globex Travel API + OAuth 2.0 server (default port 4104)
 *
 * Each service implements Authorization Code + PKCE (S256), refresh-token
 * rotation, and token revocation (RFC 7009), as LumoAuth's Token Vault expects
 * from an outside service. The data is sample data in memory.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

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

/**
 * The only address that gets an authorization code: the callback of a LumoAuth
 * connection. An OAuth server that redirects anywhere else leaks its codes.
 */
const LUMOAUTH_ORIGIN = new URL(process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').origin;
function isLumoAuthCallback(value) {
  if (!URL.canParse(value)) return false;
  const target = new URL(value);
  return target.origin === LUMOAUTH_ORIGIN && /^\/account\/connections\/\d+\/callback$/.test(target.pathname);
}

/** The date of the next Friday (never today), so that the samples are always in the future. */
function nextFriday() {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + (((5 - date.getUTCDay() + 7) % 7) || 7));
  return date.toISOString().slice(0, 10);
}

const weekday = (date) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });

/** Sample flights served by Globex Travel. */
const FLIGHTS = () => [
  {
    id: 'FLT-TP204',
    flightNumber: 'TP-204',
    carrier: 'Atlantic Air',
    origin: 'BOS',
    destination: 'LIS',
    destinationCity: 'Lisbon',
    day: 'Friday',
    date: nextFriday(),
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
    date: nextFriday(),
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
    date: nextFriday(),
    departureTime: '17:55',
    arrivalTime: '07:20+1',
    stops: 0,
    cabin: 'Business Class',
    priceUsd: 1280,
  },
];

/** The events that every calendar account starts with. */
const sampleEvents = () => [
  {
    id: 'evt_standup',
    title: 'Northwind product standup',
    day: 'Friday',
    date: nextFriday(),
    startTime: '09:30',
    endTime: '10:00',
    location: 'Room 3B / Video',
  },
  {
    id: 'evt_design_review',
    title: 'Q1 design review with Maya Chen',
    day: 'Friday',
    date: nextFriday(),
    startTime: '11:00',
    endTime: '12:00',
    location: 'Northwind HQ',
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

  // The tokens are kept in a file, so that linked accounts survive a restart.
  const file = join(dirname(fileURLToPath(import.meta.url)), '.data', `${serviceId}.json`);
  const stored = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { access: [], refresh: [] };
  const accessTokens = new Map(stored.access.filter(([, token]) => token.expiresAt > Date.now()));
  const refreshTokens = new Map(stored.refresh);
  function saveTokens() {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(file, JSON.stringify({ access: [...accessTokens], refresh: [...refreshTokens] }), { mode: 0o600 });
  }

  function issueTokenPair({ subject, scopes }) {
    const accessToken = `${serviceId}_at_${randomBytes(24).toString('base64url')}`;
    const refreshToken = `${serviceId}_rt_${randomBytes(24).toString('base64url')}`;
    const expiresAt = Date.now() + ACCESS_TOKEN_TTL_SECONDS * 1000;
    accessTokens.set(accessToken, { subject, scopes, expiresAt, refreshToken });
    refreshTokens.set(refreshToken, { subject, scopes, accessToken });
    saveTokens();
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

  /** The scopes of the request that this service knows. */
  function requestedScopes(params) {
    const asked = (params.get('scope') || '').split(/\s+/).filter((name) => defaultScopes.includes(name));
    return asked.length > 0 ? asked : defaultScopes;
  }

  /** Why an authorization request is refused, or null. It runs for the page and for the form. */
  function refuseAuthorization(params) {
    if (!safeEqual(params.get('client_id'), client.clientId)) return 'Unknown client_id.';
    if (!isLumoAuthCallback(params.get('redirect_uri') || '')) return 'This redirect_uri is not registered.';
    if (params.get('response_type') !== 'code') return 'response_type must be "code".';
    if (!params.get('code_challenge') || params.get('code_challenge_method') !== 'S256') {
      return 'PKCE with S256 is required.';
    }
    return null;
  }

  function renderConsentPage(query) {
    const scopes = requestedScopes(query);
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
      const refusal = refuseAuthorization(parsedUrl.searchParams);
      if (refusal) return sendJson(res, 400, { error: 'invalid_request', error_description: refusal });
      return sendHtml(res, 200, renderConsentPage(parsedUrl.searchParams));
    }

    // OAuth 2.0 Authorization Endpoint (POST processes Approve / Deny)
    if (req.method === 'POST' && pathname === '/oauth/authorize') {
      const form = new URLSearchParams(await readBody(req));
      const refusal = refuseAuthorization(form);
      if (refusal) return sendJson(res, 400, { error: 'invalid_request', error_description: refusal });
      const redirectUri = form.get('redirect_uri');
      const state = form.get('state') || '';
      const decision = form.get('decision') || 'deny';
      const target = new URL(redirectUri);
      if (state) target.searchParams.set('state', state);

      if (decision !== 'allow') {
        target.searchParams.set('error', 'access_denied');
        target.searchParams.set('error_description', 'The person declined the consent request.');
        res.writeHead(302, { Location: target.toString() });
        return res.end();
      }

      const code = `${serviceId}_code_${randomBytes(18).toString('base64url')}`;
      authCodes.set(code, {
        redirectUri,
        subject: form.get('subject') || 'jordan@northwind-labs.example',
        scopes: requestedScopes(form),
        codeChallenge: form.get('code_challenge'),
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
        if (params.get('redirect_uri') !== record.redirectUri) {
          return sendJson(res, 400, {
            error: 'invalid_grant',
            error_description: 'redirect_uri does not match the authorization request.',
          });
        }
        if (!safeEqual(sha256Base64Url(params.get('code_verifier') || ''), record.codeChallenge)) {
          return sendJson(res, 400, {
            error: 'invalid_grant',
            error_description: 'PKCE code_verifier mismatch.',
          });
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
        // A refresh token works once. The access token before it lives until it expires,
        // because a call that already started may still use it.
        refreshTokens.delete(token);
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
      saveTokens();
      console.log(`[${serviceId}] LumoAuth revoked the tokens of an unlinked account.`);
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
/** Each account has its own calendar. */
const calendars = new Map();
function eventsOf(account) {
  if (!calendars.has(account)) calendars.set(account, sampleEvents());
  return calendars.get(account);
}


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
      const events = eventsOf(auth.token.subject);
      const items = day ? events.filter((e) => e.day.toLowerCase() === day.toLowerCase()) : events;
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
      if (!body.title || !/^\d{4}-\d{2}-\d{2}$/.test(body.date || '')) {
        return sendJson(res, 422, { error: 'validation_error', message: 'title and date (YYYY-MM-DD) are required.' });
      }
      const created = {
        id: `evt_${randomBytes(6).toString('hex')}`,
        title: String(body.title),
        day: weekday(body.date),
        date: body.date,
        startTime: String(body.startTime || ''),
        endTime: String(body.endTime || ''),
        location: String(body.location || ''),
      };
      eventsOf(auth.token.subject).push(created);
      return sendJson(res, 201, { event: created });
    }

    return sendJson(res, 404, { error: 'not_found', message: `No Calendar route for ${req.method} ${pathname}` });
  },
});

// -----------------------------------------------------------------------------
// 2. Globex Travel API (port 4104)
// -----------------------------------------------------------------------------
const bookings = [];
const findFlight = (id) => FLIGHTS().find((f) => f.id === id || f.flightNumber === id);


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
      const matching = FLIGHTS().filter((f) => {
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

    if (req.method === 'GET' && pathname.startsWith('/v1/flights/')) {
      const auth = verifyBearer(req, 'travel:search');
      if (!auth.ok) return sendJson(res, auth.status, { error: auth.error, message: auth.description });
      const flight = findFlight(decodeURIComponent(pathname.slice('/v1/flights/'.length)));
      return flight
        ? sendJson(res, 200, { flight })
        : sendJson(res, 404, { error: 'flight_not_found', message: 'Globex Travel has no such flight.' });
    }

    if (req.method === 'GET' && pathname === '/v1/bookings') {
      const auth = verifyBearer(req, 'travel:search');
      if (!auth.ok) return sendJson(res, auth.status, { error: auth.error, message: auth.description });
      return sendJson(res, 200, {
        account: auth.token.subject,
        bookings: bookings.filter((b) => b.passenger === auth.token.subject),
      });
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
      const flight = findFlight(body.flightId);
      if (!flight) {
        return sendJson(res, 404, { error: 'flight_not_found', message: 'Globex Travel has no such flight.' });
      }
      if (body.priceUsd !== flight.priceUsd) {
        return sendJson(res, 409, { error: 'price_changed', message: 'The price changed. Search again.' });
      }
      const booking = {
        bookingId: `BKG-${randomBytes(3).toString('hex').toUpperCase()}`,
        pnr: `GX${randomBytes(2).toString('hex').toUpperCase()}`,
        status: 'confirmed',
        flight,
        priceUsd: flight.priceUsd,
        passenger: auth.token.subject,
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
