#!/usr/bin/env node
// Cartwise Shop API — Express 5 server built on @lumoauth/express poppySession()
// and @lumoauth/backend.
//
// Serves:
//   - Discovery documents on Cartwise's own domain (proxied from LumoAuth, never redirected):
//       GET /.well-known/poppy.json
//       GET /.well-known/oauth-protected-resource
//   - OpenAPI description:
//       GET /openapi.json
//   - Personal Agent Protocol endpoints verified by poppySession():
//       GET /api/catalog
//       GET /api/cart, POST /api/cart, DELETE /api/cart
//       GET /api/orders              (requires scope `orders:read`)
//       POST /api/orders             (requires scope `orders:write`)
//       POST /api/orders/:id/cancel  (requires scope `orders:write`)
//       GET /api/tasks
//   - Browser-session join endpoints (Personal Agent Protocol 1.0, section 6):
//       GET  /poppy/browser-session
//       POST /poppy/browser-session/authorize
//       POST /poppy/browser-session
//       GET  /orders
//   - Built-in first-run setup check and live "How this works" dashboard:
//       GET /
//       GET /how-this-works
//       GET /api/how-this-works
//       GET /api/how-this-works/stream

import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { PoppyModule } from '@lumoauth/backend';
import { poppySession } from '@lumoauth/express';
import {
  CATALOG,
  addToCart,
  buildOpenApiSpec,
  buildShopTasks,
  cancelOrder,
  clearCart,
  getCart,
  ordersOf,
  placeOrder,
} from './catalog.mjs';
import {
  DOCS,
  HowThisWorksStore,
  escapeHtml,
  getConfigStatus,
  inspectProtocolHeaders,
  renderHomePage,
  renderHowThisWorksPage,
} from './how-this-works.mjs';

// Load root ../.env automatically when running locally without overwriting shell vars.
function loadDotEnv() {
  const candidates = [
    resolve(dirname(fileURLToPath(import.meta.url)), '../../.env'),
    resolve(process.cwd(), '.env'),
  ];
  for (const filePath of candidates) {
    if (!existsSync(filePath)) continue;
    const content = readFileSync(filePath, 'utf8');
    for (const rawLine of content.split(/\r?\n/)) {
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
    break;
  }
}

loadDotEnv();

const PORT = Number(process.env.PORT || 8787);
const PUBLIC_ORIGIN = (process.env.PUBLIC_ORIGIN || `http://localhost:${PORT}`).replace(/\/+$/, '');
const BASE_URL = (process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
const ORG_ID = (process.env.LUMOAUTH_ORG_ID || '').trim();
const CUSTOM_DOMAIN = (process.env.LUMOAUTH_CUSTOM_DOMAIN || '')
  .trim()
  .replace(/^https?:\/\//i, '')
  .replace(/\/+$/, '');
const CLIENT_ID = (process.env.LUMOAUTH_CLIENT_ID || '').trim();
const CLIENT_SECRET = (process.env.LUMOAUTH_CLIENT_SECRET || '').trim();
const COMPANY_DOMAIN = (process.env.COMPANY_DOMAIN || new URL(PUBLIC_ORIGIN).host).trim().toLowerCase();

const LUMO_API_BASE = CUSTOM_DOMAIN
  ? `https://${CUSTOM_DOMAIN}/api/v1`
  : `${BASE_URL}/orgs/${ORG_ID}/api/v1`;

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const hostnameOf = (origin) => {
  try {
    return new URL(origin).hostname;
  } catch {
    return '';
  }
};
const DASHBOARD_ON = LOOPBACK_HOSTS.has(hostnameOf(PUBLIC_ORIGIN));

const runtimeConfig = {
  dashboard: DASHBOARD_ON,
  port: PORT,
  publicOrigin: PUBLIC_ORIGIN,
  baseUrl: BASE_URL,
  orgId: ORG_ID,
  customDomain: CUSTOM_DOMAIN,
  clientId: CLIENT_ID,
  clientSecret: CLIENT_SECRET,
  companyDomain: COMPANY_DOMAIN,
  lumoApiBase: LUMO_API_BASE,
};

const configStatus = getConfigStatus(runtimeConfig);
const howThisWorks = new HowThisWorksStore();

// Session checks need only the credentials of the confidential application.
// The shop never uses the Admin API key: that key is for the seed script.
const poppyClient = configStatus.ready
  ? new PoppyModule({
      baseUrl: CUSTOM_DOMAIN ? undefined : BASE_URL,
      customDomain: CUSTOM_DOMAIN || undefined,
      orgId: ORG_ID || undefined,
      clientId: CLIENT_ID,
      clientSecret: CLIENT_SECRET,
    })
  : null;

/**
 * Wrap the SDK Poppy verifier so every route uses @lumoauth/express poppySession()
 * while also publishing safe, decoded telemetry to /how-this-works.
 */
const instrumentedLumo = poppyClient
  ? {
      poppy: {
        async verifyRequest(incoming, options) {
          const result = await poppyClient.verifyRequest(incoming, options);
          const decodedTokens = inspectProtocolHeaders(incoming.headers);
          const pathOnly = new URL(incoming.url).pathname;

          if (result.active) {
            const usesDpop = result.account?.tokenType?.toLowerCase() === 'dpop';
            howThisWorks.record({
              title: result.signedIn
                ? `Verified signed-in Poppy request (${result.account.tokenType})`
                : 'Verified signed-out Poppy Session request',
              state: 'done',
              request: { method: incoming.method, url: pathOnly },
              note: result.signedIn
                ? `LumoAuth verified the Session JWT, delegation, and ${result.account.tokenType} access token for ${result.clientName}.`
                : `LumoAuth verified the Session JWT and delegation for ${result.clientName} (Session #${result.session.id}).`,
              verified: result,
              tokens: decodedTokens,
              docsHref: usesDpop ? DOCS.dpop : DOCS.verify,
            });
          } else {
            const docsHref =
              result.error === 'invalid_token'
                ? DOCS.accountSelfService
                : result.error === 'account_required' || result.error === 'insufficient_scope'
                  ? DOCS.errors
                  : DOCS.verify;
            howThisWorks.record({
              title: `Refused personal agent request (${result.error})`,
              state: 'failed',
              request: { method: incoming.method, url: pathOnly },
              status: result.response.status,
              note: 'poppySession() relayed LumoAuth’s refusal headers and body unchanged.',
              error: `${result.error}: ${result.errorDescription}`,
              tokens: decodedTokens,
              docsHref,
            });
          }
          return result;
        },
      },
    }
  : null;

/**
 * Route-level Personal Agent Protocol guard powered by @lumoauth/express poppySession().
 * Falls back to a clear 503 setup message when .env is not yet configured so the
 * server still boots and renders the first-run setup page at /how-this-works.
 */
function requirePoppy(requiredScope) {
  if (!instrumentedLumo) {
    return (req, res) => {
      res.status(503).json({
        error: 'not_configured',
        error_description: `Cartwise is missing ${configStatus.missing.join(', ')}. Run \`npm run seed\` or open ${PUBLIC_ORIGIN}/.`,
      });
    };
  }
  return poppySession({
    lumo: instrumentedLumo,
    publicOrigin: PUBLIC_ORIGIN,
    requiredScope,
    onError(error, req) {
      howThisWorks.record({
        title: 'Verification call to LumoAuth failed',
        state: 'failed',
        request: { method: req.method, url: req.originalUrl?.split('?')[0] ?? '/' },
        status: 503,
        error: error.cause?.message || error.message,
        note: 'Check LUMOAUTH_CLIENT_ID, LUMOAUTH_CLIENT_SECRET, and that Personal Agent Protocol is switched on.',
        docsHref: DOCS.verify,
      });
    },
  });
}

// ---------------------------------------------------------------------------
// Browser-session join state (Personal Agent Protocol 1.0, section 6)
// ---------------------------------------------------------------------------
const IS_HTTPS = PUBLIC_ORIGIN.startsWith('https://');
const JOIN_COOKIE = IS_HTTPS ? '__Host-poppy_join' : 'cartwise_poppy_join';
const SESSION_COOKIE = IS_HTTPS ? '__Host-cartwise_session' : 'cartwise_shop_session';
const COOKIE_SECURE = IS_HTTPS ? '; Secure' : '';
const CODE_LIFETIME_SECONDS = 60;

const joinCodes = new Map();
const browserSessions = new Map();

const randomToken = (bytes = 24) => randomBytes(bytes).toString('base64url');

function cookieOf(req, name) {
  for (const part of (req.headers.cookie || '').split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return rest.join('=');
  }
  return null;
}

function sameString(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

function forgetExpiredCodes() {
  const now = Date.now();
  for (const [code, entry] of joinCodes) {
    if (entry.expiresAt < now - 60_000) joinCodes.delete(code);
  }
}

// ---------------------------------------------------------------------------
// Express application
// ---------------------------------------------------------------------------
const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '64kb' }));

// The dashboard shows sessions, account IDs and decoded claims, and it can end a
// Session. It has no sign-in of its own, so it answers on this computer only: the
// shop must run on a loopback address, and the Host header must name that address.
app.use(['/how-this-works', '/api/how-this-works'], (req, res, next) => {
  if (DASHBOARD_ON && LOOPBACK_HOSTS.has(hostnameOf(`http://${req.headers.host}`))) return next();
  return res.status(404).json({
    error: 'not_found',
    error_description: 'The dashboard runs only when PUBLIC_ORIGIN is a localhost address.',
  });
});

// Health check for Docker Compose and e2e verification.
app.get('/healthz', (_req, res) => {
  res.json({
    ok: true,
    configured: configStatus.ready,
    missing: configStatus.missing,
    companyDomain: COMPANY_DOMAIN,
    publicOrigin: PUBLIC_ORIGIN,
  });
});

// Landing page and interactive "How this works" dashboard.
app.get('/', (_req, res) => {
  res
    .type('html')
    .set('Cache-Control', 'no-store')
    .send(renderHomePage({ configStatus, catalog: CATALOG, config: runtimeConfig }));
});

app.get('/how-this-works', (_req, res) => {
  res
    .type('html')
    .set('Cache-Control', 'no-store')
    .send(
      renderHowThisWorksPage({
        configStatus,
        events: howThisWorks.listEvents(),
        sessions: howThisWorks.listSessions(),
        config: runtimeConfig,
      }),
    );
});

app.get('/api/how-this-works', (_req, res) => {
  res.set('Cache-Control', 'no-store').json({
    config: configStatus,
    events: howThisWorks.listEvents(),
    sessions: howThisWorks.listSessions(),
  });
});

app.get('/api/how-this-works/stream', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();
  res.write(': connected\n\n');
  const unsubscribe = howThisWorks.subscribe(res);
  req.on('close', unsubscribe);
});

app.post('/api/how-this-works/sessions/end', async (req, res) => {
  if (!poppyClient) {
    return res.status(503).json({ error: 'not_configured' });
  }
  // Another website must not be able to end a Session through the visitor's browser.
  if (req.headers.origin !== `${req.protocol}://${req.headers.host}`) {
    return res.status(403).json({ error: 'forbidden', error_description: 'Send this request from the dashboard.' });
  }
  const { clientId, sid } = req.body ?? {};
  if (typeof clientId !== 'string' || typeof sid !== 'string' || !clientId || !sid) {
    return res.status(400).json({ error: 'invalid_request', error_description: 'clientId and sid are required.' });
  }
  const outcome = await poppyClient.endSession(clientId, sid);
  howThisWorks.markSessionEnded(clientId, sid);
  howThisWorks.record({
    title: 'Ended Poppy Session from shop dashboard',
    state: 'done',
    request: { method: 'POST', url: '/poppy/sessions/end' },
    status: 200,
    note: outcome.ended
      ? `Session ${sid} ended. The personal agent's next request with this sid receives 400 session_ended. Its sign-in stays valid in a new Session.`
      : `Session ${sid} was already ended.`,
    docsHref: DOCS.verify,
  });
  return res.json(outcome);
});

// ---------------------------------------------------------------------------
// 1. Discovery documents (specification section 3) — proxied, NEVER redirected.
// ---------------------------------------------------------------------------
async function proxyDiscoveryDocument(res, name) {
  if (!ORG_ID && !CUSTOM_DOMAIN) {
    return res.status(503).json({
      error: 'not_configured',
      error_description: 'Set LUMOAUTH_ORG_ID (or LUMOAUTH_CUSTOM_DOMAIN) in .env first.',
    });
  }
  const upstreamUrl = `${LUMO_API_BASE}/poppy/documents/${encodeURIComponent(COMPANY_DOMAIN)}/${name}`;
  const upstream = await fetch(upstreamUrl, { redirect: 'error' });
  const bodyText = await upstream.text();

  howThisWorks.record({
    title: `Served discovery document /.well-known/${name}`,
    state: upstream.status === 200 ? 'done' : 'failed',
    request: { method: 'GET', url: `/.well-known/${name}` },
    status: upstream.status,
    note:
      upstream.status === 200
        ? `Proxied from LumoAuth without redirecting so the document speaks for ${COMPANY_DOMAIN}.`
        : `LumoAuth answered HTTP ${upstream.status}. Run \`npm run seed\` to turn on Personal Agent Protocol for ${COMPANY_DOMAIN}.`,
    error: upstream.status === 200 ? null : `Upstream answered HTTP ${upstream.status}`,
    docsHref: DOCS.discovery,
  });

  if (upstream.status !== 200) {
    return res.status(upstream.status === 404 ? 404 : 502).json({
      error: upstream.status === 404 ? 'not_found' : 'upstream_error',
      error_description: `LumoAuth returned HTTP ${upstream.status} for ${name}.`,
    });
  }
  return res
    .status(200)
    .set({
      'Content-Type': 'application/json',
      'Cache-Control': 'public, max-age=300',
    })
    .send(bodyText);
}

app.get('/.well-known/poppy.json', async (_req, res) => proxyDiscoveryDocument(res, 'poppy.json'));
app.get('/.well-known/oauth-protected-resource', async (_req, res) =>
  proxyDiscoveryDocument(res, 'oauth-protected-resource'),
);
app.get('/openapi.json', (_req, res) => {
  res.set('Cache-Control', 'public, max-age=300').json(buildOpenApiSpec(PUBLIC_ORIGIN));
});

// ---------------------------------------------------------------------------
// 2. Signed-out & signed-in Session APIs (catalog, cart, tasks)
// ---------------------------------------------------------------------------
app.get('/api/catalog', requirePoppy(), (req, res) => {
  const { session, signedIn, clientId, clientName } = req.poppy;
  res.set('Cache-Control', 'no-store').json({
    shop: 'Cartwise',
    products: CATALOG,
    cart: getCart(session.id),
    session: { id: session.id, sid: session.sid, is_new: session.isNew },
    agent: { client_id: clientId, client_name: clientName },
    signed_in: signedIn,
  });
});

app.get('/api/cart', requirePoppy(), (req, res) => {
  res.set('Cache-Control', 'no-store').json({
    session_id: req.poppy.session.id,
    signed_in: req.poppy.signedIn,
    cart: getCart(req.poppy.session.id),
  });
});

app.post('/api/cart', requirePoppy(), (req, res) => {
  const { sku, quantity = 1 } = req.body ?? {};
  const updated = addToCart(req.poppy.session.id, sku, Number(quantity));
  if (updated.error) {
    return res.status(400).json({ error: 'invalid_request', error_description: updated.error });
  }
  return res.set('Cache-Control', 'no-store').json({
    session_id: req.poppy.session.id,
    signed_in: req.poppy.signedIn,
    cart: updated.cart,
  });
});

app.delete('/api/cart', requirePoppy(), (req, res) => {
  res.set('Cache-Control', 'no-store').json({
    session_id: req.poppy.session.id,
    cart: clearCart(req.poppy.session.id),
  });
});

app.get('/api/tasks', requirePoppy(), (req, res) => {
  res.set('Cache-Control', 'no-store').json(
    buildShopTasks({
      companyDomain: COMPANY_DOMAIN,
      hostedTasksEndpoint: `${LUMO_API_BASE}/poppy/tasks`,
      hostedFeedbackEndpoint: `${LUMO_API_BASE}/poppy/feedback`,
    }),
  );
});

// ---------------------------------------------------------------------------
// 3. Customer account APIs (require signed-in scopes checked by poppySession)
// ---------------------------------------------------------------------------
app.get('/api/orders', requirePoppy('orders:read'), (req, res) => {
  const { account, session, clientId, clientName } = req.poppy;
  res.set('Cache-Control', 'no-store').json({
    shop: 'Cartwise',
    account: account.sub,
    token_type: account.tokenType,
    scopes: account.scopes,
    session_id: session.id,
    agent: { client_id: clientId, client_name: clientName },
    orders: ordersOf(account.sub),
  });
});

app.post('/api/orders', requirePoppy('orders:write'), (req, res) => {
  const { account, session, clientId } = req.poppy;
  const idempotencyKey = typeof req.headers['idempotency-key'] === 'string'
    ? req.headers['idempotency-key'].trim()
    : '';
  const result = placeOrder({
    accountSub: account.sub,
    sessionId: session.id,
    agentClientId: clientId,
    body: req.body,
    idempotencyKey,
  });
  if (result.error) {
    return res.status(400).json({ error: 'invalid_request', error_description: result.error });
  }
  return res
    .status(result.replayed ? 200 : 201)
    .set('Cache-Control', 'no-store')
    .json({
      order: result.order,
      replayed: result.replayed,
      account: account.sub,
      token_type: account.tokenType,
    });
});

app.post('/api/orders/:id/cancel', requirePoppy('orders:write'), (req, res) => {
  const { account } = req.poppy;
  const outcome = cancelOrder(account.sub, req.params.id);
  if (!outcome) {
    return res.status(404).json({ error: 'not_found', error_description: 'Order not found for this account.' });
  }
  if (outcome.error) {
    return res.status(409).json({ error: 'cannot_cancel', error_description: outcome.error });
  }
  return res.set('Cache-Control', 'no-store').json({ order: outcome.order });
});

// ---------------------------------------------------------------------------
// 4. Browser-session join (Personal Agent Protocol 1.0, section 6)
// ---------------------------------------------------------------------------
const authorizeSignedOut = requirePoppy();
const authorizeSignedIn = requirePoppy('poppy:browser-sign-in');

app.get('/poppy/browser-session', (_req, res) => {
  forgetExpiredCodes();
  const code = `bc_${randomToken()}`;
  const cookie = randomToken();
  joinCodes.set(code, {
    cookie,
    expiresAt: Date.now() + CODE_LIFETIME_SECONDS * 1000,
    authorized: null,
    submitted: false,
  });
  res
    .status(200)
    .set({
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "frame-ancestors 'none'",
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Set-Cookie': `${JOIN_COOKIE}=${cookie}; Path=/; Max-Age=${CODE_LIFETIME_SECONDS}${COOKIE_SECURE}; HttpOnly; SameSite=Strict`,
    })
    .send(
      `<!doctype html><meta charset="utf-8"><title>Cartwise Browser Session</title>` +
        `<form method="post" action="/poppy/browser-session">` +
        `<input type="hidden" name="code" value="${escapeHtml(code)}">` +
        `<button type="submit">Continue to Cartwise</button></form>`,
    );
});

app.post(
  '/poppy/browser-session/authorize',
  (req, res, next) => (req.headers.authorization ? authorizeSignedIn(req, res, next) : authorizeSignedOut(req, res, next)),
  (req, res) => {
    const code = typeof req.body?.code === 'string' ? req.body.code : '';
    const entry = joinCodes.get(code);
    if (!entry || entry.expiresAt < Date.now() || entry.authorized !== null) {
      return res.status(400).json({ error: 'invalid_request' });
    }
    entry.authorized = {
      poppySessionId: req.poppy.session.id,
      personalAgent: req.poppy.clientId,
      sid: req.poppy.session.sid,
      userId: req.poppy.userId,
      clientName: req.poppy.clientName,
      account: req.poppy.account ? { sub: req.poppy.account.sub, scope: req.poppy.account.scope } : null,
    };
    howThisWorks.record({
      title: 'Personal agent authorized a browser-session join code',
      state: 'done',
      request: { method: 'POST', url: '/poppy/browser-session/authorize' },
      status: 204,
      note: entry.authorized.account
        ? `Joined browser will act for ${entry.authorized.account.sub} while the Session remains signed in.`
        : 'Joined browser will share the signed-out Session cart.',
      verified: req.poppy,
      docsHref: DOCS.browserJoin,
    });
    return res.status(204).set('Cache-Control', 'no-store').end();
  },
);

app.post('/poppy/browser-session', express.urlencoded({ extended: false, limit: '16kb' }), (req, res) => {
  const code = typeof req.body?.code === 'string' ? req.body.code : '';
  const entry = joinCodes.get(code);
  const joinCookie = cookieOf(req, JOIN_COOKIE);
  const firstSubmission = entry !== undefined && !entry.submitted;
  if (entry) entry.submitted = true;

  const accepted =
    firstSubmission &&
    joinCookie !== null &&
    sameString(joinCookie, entry.cookie) &&
    entry.authorized !== null &&
    entry.expiresAt >= Date.now();

  if (!accepted) {
    return res.status(400).type('html').send('<p>This browser-session code could not be used. Start again.</p>');
  }

  const sessionCookieValue = randomToken(32);
  browserSessions.set(sessionCookieValue, entry.authorized);
  joinCodes.delete(code);

  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Location', '/orders');
  res.setHeader('Set-Cookie', [
    `${SESSION_COOKIE}=${sessionCookieValue}; Path=/; Max-Age=3600${COOKIE_SECURE}; HttpOnly; SameSite=Lax`,
    `${JOIN_COOKIE}=; Path=/; Max-Age=0${COOKIE_SECURE}; HttpOnly; SameSite=Strict`,
  ]);
  return res.status(303).end();
});

app.get('/orders', async (req, res) => {
  const cookie = cookieOf(req, SESSION_COOKIE);
  const joined = cookie ? browserSessions.get(cookie) : undefined;
  if (!joined || !poppyClient) {
    return res
      .status(200)
      .type('html')
      .set('Cache-Control', 'no-store')
      .send('<!doctype html><meta charset="utf-8"><title>Cartwise Orders</title><h1>Your Cartwise orders</h1><p data-state="visitor">You are browsing as a visitor. Sign in through your personal agent to view orders.</p>');
  }

  // Ask LumoAuth for the live Session state on every page load so ending the
  // Session or revoking the agent takes effect at once.
  const state = await poppyClient.getSessionStatus(joined.personalAgent, joined.sid);
  if (state.status !== 'active') {
    browserSessions.delete(cookie);
    return res
      .status(200)
      .type('html')
      .set({
        'Cache-Control': 'no-store',
        'Set-Cookie': `${SESSION_COOKIE}=; Path=/; Max-Age=0${COOKIE_SECURE}; HttpOnly; SameSite=Lax`,
      })
      .send('<!doctype html><meta charset="utf-8"><title>Cartwise Orders</title><h1>Your Cartwise orders</h1><p data-state="visitor">Your Poppy Session ended. You are browsing as a visitor.</p>');
  }

  const account = joined.account && state.signedIn && state.account === joined.account.sub ? joined.account : null;
  if (!account) {
    return res
      .status(200)
      .type('html')
      .set('Cache-Control', 'no-store')
      .send(`<!doctype html><meta charset="utf-8"><title>Cartwise Orders</title><h1>Your Cartwise orders</h1><p data-state="joined">Joined to a Session of ${escapeHtml(joined.clientName)} (signed out).</p>`);
  }

  if (!account.scope.split(' ').includes('orders:read')) {
    return res
      .status(403)
      .type('html')
      .set('Cache-Control', 'no-store')
      .send('<!doctype html><meta charset="utf-8"><title>Cartwise Orders</title><h1>Your Cartwise orders</h1><p data-state="missing-scope">This page requires the <code>orders:read</code> scope.</p>');
  }

  const rows = ordersOf(account.sub)
    .map(
      (order) =>
        `<li><strong>${escapeHtml(order.id)}</strong> — ${escapeHtml(order.status)} — $${order.total_usd.toFixed(2)} (${escapeHtml(order.items.map((i) => `${i.quantity}x ${i.sku}`).join(', '))})</li>`,
    )
    .join('');

  return res
    .status(200)
    .type('html')
    .set('Cache-Control', 'no-store')
    .send(
      `<!doctype html><meta charset="utf-8"><title>Cartwise Orders</title>` +
        `<h1>Your Cartwise orders</h1>` +
        `<p data-state="signed-in">Signed in through ${escapeHtml(joined.clientName)}.</p>` +
        `<ul>${rows}</ul>`,
    );
});

// Express 5 error handler — never log request headers (Poppy-Session, Authorization, DPoP are secrets).
app.use((err, req, res, _next) => {
  const pathOnly = req.originalUrl?.split('?')[0] ?? '/';
  console.error(`${req.method} ${pathOnly}: ${err?.message || 'Unexpected error'}`);
  if (!res.headersSent) {
    res.status(502).json({ error: 'server_error', error_description: 'Upstream or internal error.' });
  }
});

app.listen(PORT, () => {
  console.log(`Cartwise Shop API listening on ${PUBLIC_ORIGIN} (port ${PORT})`);
  if (DASHBOARD_ON) console.log(`  How this works:  ${PUBLIC_ORIGIN}/how-this-works`);
  console.log(`  Company domain:  ${COMPANY_DOMAIN}`);
  console.log(`  LumoAuth API:    ${LUMO_API_BASE}`);
  if (!configStatus.ready) {
    console.log(`  Setup required:  missing ${configStatus.missing.join(', ')} — open ${PUBLIC_ORIGIN}/`);
  }
});
