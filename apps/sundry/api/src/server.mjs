// Sundry Orders & Webhook Service (Express 5 + @lumoauth/express).
//
// Responsibilities:
//   1. Serve the product catalogue and create guest orders at checkout.
//   2. Provision a passwordless LumoAuth shopper account during guest checkout
//      (so LumoAuth's magic-link endpoint can email the shopper without leaking
//      account existence, and so `user.created` webhooks fire on first purchase).
//   3. Verify shopper Bearer access tokens with @lumoauth/express (`LumoAuthBackend`)
//      and link guest orders to the signed-in shopper (`sub`).
//   4. Receive, verify (HMAC-SHA256 with rotation window), and deduplicate
//      LumoAuth webhooks (`user.created`, `user.login`), then forward clean
//      marketing/CRM events downstream.

import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { LumoAuthBackend, LumoAuthApiError, LumoAuthRateLimitError } from '@lumoauth/express';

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
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}
loadDotEnv();

const PORT = Number(process.env.PORT || process.env.ORDERS_API_PORT || 4100);
const LUMOAUTH_URL = (process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
const LUMOAUTH_ORG_ID = (process.env.LUMOAUTH_ORG_ID || '').trim();
const LUMOAUTH_API_KEY = (process.env.LUMOAUTH_API_KEY || '').trim();
const LUMOAUTH_CLIENT_ID = (process.env.LUMOAUTH_CLIENT_ID || process.env.NEXT_PUBLIC_LUMOAUTH_CLIENT_ID || '').trim();
const LUMOAUTH_CLIENT_SECRET = (process.env.LUMOAUTH_CLIENT_SECRET || '').trim();
const WEBHOOK_SECRET = (process.env.LUMOAUTH_WEBHOOK_SECRET || '').trim();
const ALLOW_UNSIGNED_WEBHOOKS = process.env.ALLOW_UNSIGNED_WEBHOOKS === '1';
const FORWARD_URL = (process.env.FORWARD_URL || '').trim();
const FORWARD_TOKEN = (process.env.FORWARD_TOKEN || '').trim();
const WEB_URL = (process.env.WEB_URL || 'http://localhost:3000').replace(/\/+$/, '');

const WEBHOOK_MAX_AGE_SECONDS = 300;
const API_BASE = LUMOAUTH_ORG_ID ? `${LUMOAUTH_URL}/orgs/${LUMOAUTH_ORG_ID}/api/v1` : '';

// Lazy LumoAuthBackend instance so the service still boots cleanly before .env is filled.
let backendClient = null;
function getLumoBackend() {
  if (backendClient) return backendClient;
  if (!LUMOAUTH_ORG_ID || !LUMOAUTH_API_KEY) return null;
  backendClient = new LumoAuthBackend({
    baseUrl: LUMOAUTH_URL,
    orgId: LUMOAUTH_ORG_ID,
    secretKey: LUMOAUTH_API_KEY,
    clientId: LUMOAUTH_CLIENT_ID || undefined,
    clientSecret: LUMOAUTH_CLIENT_SECRET || undefined,
  });
  return backendClient;
}

// ── Product catalogue (authoritative server-side pricing) ────────────────────
const PRODUCTS = [
  {
    sku: 'kettle-gooseneck',
    name: 'Electric Kettle',
    subtitle: '0.9L matte-black stainless steel gooseneck kettle with variable hold.',
    priceCents: 8900,
    category: 'Brewing',
    badge: 'Bestseller',
  },
  {
    sku: 'mug-stoneware',
    name: 'Stoneware Mug',
    subtitle: 'Wheel-thrown 320ml speckled clay mug with raw terracotta base.',
    priceCents: 2400,
    category: 'Tableware',
    badge: 'Small batch',
  },
  {
    sku: 'grinder-burr',
    name: 'Burr Grinder',
    subtitle: '40-step hardened steel conical burr grinder for pour-over and espresso.',
    priceCents: 14500,
    category: 'Brewing',
    badge: 'Staff pick',
  },
];
const PRODUCTS_BY_SKU = new Map(PRODUCTS.map((p) => [p.sku, p]));

// ── In-memory stores (sufficient for a local walkthrough) ────────────────────
/** @type {Map<string, any>} */
const orders = new Map();
/** @type {Set<string>} */
const seenDeliveries = new Set();
/** @type {Array<any>} */
const webhookLog = [];
/** @type {Array<any>} */
const crmEvents = [];

// Seed one illustrative delivered order for the demo shopper Maya Chen.
orders.set('ORD-1001', {
  id: 'ORD-1001',
  email: 'maya.chen@example.com',
  customerId: null,
  status: 'pending_verification',
  guestClaimToken: 'demo-maya-order',
  items: [
    { sku: 'mug-stoneware', name: 'Stoneware Mug', unitPriceCents: 2400, quantity: 2, lineTotalCents: 4800 },
  ],
  totalCents: 4800,
  currency: 'USD',
  createdAt: new Date(Date.now() - 1000 * 60 * 60 * 24 * 3).toISOString(),
  linkedAt: null,
});

function formatOrderForClient(order) {
  return {
    id: order.id,
    email: order.email,
    customerId: order.customerId,
    status: order.status,
    items: order.items,
    totalCents: order.totalCents,
    currency: order.currency,
    createdAt: order.createdAt,
    linkedAt: order.linkedAt,
  };
}

// ── Structured "How this works" trace helper (never logs raw tokens/secrets) ─
function logFlowStep(step, detail = {}) {
  const safe = { ...detail };
  delete safe.token;
  delete safe.secret;
  delete safe.password;
  console.log(`[sundry-api] ${step}`, Object.keys(safe).length ? JSON.stringify(safe) : '');
}

/**
 * Ensure a shopper account exists in LumoAuth before the browser requests a
 * magic link. LumoAuth's `/oauth/magic-link` only mails existing accounts so it
 * cannot be abused to spam unknown addresses; creating the account server-side
 * on checkout keeps the shopper's flow passwordless and triggers `user.created`.
 */
async function ensureShopperAccount(email) {
  if (!API_BASE || !LUMOAUTH_API_KEY) {
    return { provisioned: false, reason: 'admin_api_not_configured' };
  }
  const normalized = email.trim().toLowerCase();
  const headers = {
    'X-API-Key': LUMOAUTH_API_KEY,
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };

  // Search existing accounts first to avoid duplicate-email 409s.
  const searchRes = await fetch(
    `${API_BASE}/admin/users?search=${encodeURIComponent(normalized)}&limit=20`,
    { headers },
  );
  if (searchRes.ok) {
    const payload = await searchRes.json();
    const match = (payload.data ?? []).find(
      (u) => typeof u.email === 'string' && u.email.toLowerCase() === normalized,
    );
    if (match) {
      logFlowStep('shopper.lookup', {
        method: 'GET',
        url: `/orgs/${LUMOAUTH_ORG_ID}/api/v1/admin/users`,
        status: searchRes.status,
        outcome: 'existing_account',
      });
      return { provisioned: true, created: false };
    }
  }

  // Create a passwordless shopper account (random unshared password, email verified on magic-link click).
  const displayName = normalized.split('@')[0].replace(/[._-]+/g, ' ').trim() || 'Sundry Shopper';
  const createRes = await fetch(`${API_BASE}/admin/users`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      email: normalized,
      name: displayName,
      password: `${randomBytes(24).toString('base64url')}#Aa1`,
      emailVerified: false,
    }),
  });

  if (createRes.status === 409) {
    return { provisioned: true, created: false };
  }
  if (!createRes.ok) {
    const body = await createRes.text();
    logFlowStep('shopper.provision.error', { status: createRes.status, detail: body.slice(0, 160) });
    return { provisioned: false, reason: `http_${createRes.status}` };
  }

  logFlowStep('shopper.provisioned', {
    method: 'POST',
    url: `/orgs/${LUMOAUTH_ORG_ID}/api/v1/admin/users`,
    status: createRes.status,
    docs: 'https://docs.lumoauth.dev/api-reference/users',
  });
  return { provisioned: true, created: true };
}

/**
 * Verify a shopper's Bearer access token with LumoAuth.
 * Uses RFC 7662 introspection via @lumoauth/express (`LumoAuthBackend`) when
 * confidential client credentials are available, and fetches OIDC `/userinfo`
 * for the verified email claim.
 */
async function verifyBearerShopper(authHeader) {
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

  const lumo = getLumoBackend();
  let sub = null;
  let email = null;
  let scope = '';
  let verificationMethod = 'userinfo';

  try {
    if (lumo && LUMOAUTH_CLIENT_ID && LUMOAUTH_CLIENT_SECRET) {
      const introspection = await lumo.auth.introspect(token, { tokenTypeHint: 'access_token' });
      if (!introspection.active) {
        return { ok: false, status: 401, error: 'inactive_token' };
      }
      sub = introspection.sub ?? null;
      email = introspection.username ?? null;
      scope = introspection.scope ?? '';
      verificationMethod = 'introspect';
    }

    if (!sub || !email) {
      const userInfo = lumo
        ? await lumo.auth.getUserInfo(token)
        : await fetch(`${API_BASE}/oauth/userinfo`, {
            headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
          }).then(async (r) => {
            if (!r.ok) throw new Error(`userinfo HTTP ${r.status}`);
            return r.json();
          });
      sub = sub ?? userInfo.sub ?? null;
      email = email ?? userInfo.email ?? null;
    }

    if (!sub) {
      return { ok: false, status: 401, error: 'invalid_token' };
    }

    return {
      ok: true,
      user: {
        sub: String(sub),
        email: email ? String(email).toLowerCase() : null,
        scope,
        verificationMethod,
      },
    };
  } catch (error) {
    if (error instanceof LumoAuthRateLimitError) {
      return { ok: false, status: 429, error: 'rate_limited', retryAfter: error.retryAfter };
    }
    if (error instanceof LumoAuthApiError) {
      return { ok: false, status: 401, error: error.code || 'invalid_token' };
    }
    return { ok: false, status: 401, error: 'token_verification_failed' };
  }
}

/** Express middleware that verifies `Authorization: Bearer <token>` against LumoAuth. */
async function requireBearerShopper(req, res, next) {
  const result = await verifyBearerShopper(req.get('Authorization'));
  if (!result.ok) {
    if (result.retryAfter) res.set('Retry-After', String(result.retryAfter));
    return res.status(result.status).json({ error: result.error });
  }
  req.shopper = result.user;
  return next();
}

// ── Webhook signature verification (matches receive-webhooks recipe) ─────────
function verifyWebhookSignature(header, rawBody, secret) {
  if (!header || !secret) return null;
  const fields = Object.fromEntries(
    header.split(',').map((part) => {
      const at = part.indexOf('=');
      return at === -1 ? [part.trim(), ''] : [part.slice(0, at).trim(), part.slice(at + 1).trim()];
    }),
  );
  if (!fields.t || !fields.id || !fields.v1) return null;
  const timestamp = Number(fields.t);
  if (!Number.isFinite(timestamp) || Math.abs(Date.now() / 1000 - timestamp) > WEBHOOK_MAX_AGE_SECONDS) {
    return null;
  }
  const expected = createHmac('sha256', secret)
    .update(`${fields.t}.${fields.id}.`)
    .update(rawBody)
    .digest();
  const given = Buffer.from(fields.v1, 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected) ? fields.id : null;
}

/** Map a LumoAuth webhook envelope to the slim payload sent to marketing/CRM tools. */
function buildMarketingEvent(eventName, envelope) {
  const data = envelope?.data ?? envelope ?? {};
  const timestamp = envelope?.timestamp ?? new Date().toISOString();
  switch (eventName) {
    case 'user.created':
      return {
        type: 'signed_up',
        user_id: data.target_id ?? data.user_id ?? 'unknown',
        email: data.metadata?.email ?? data.target_name ?? null,
        at: timestamp,
      };
    case 'user.login':
      return {
        type: 'signed_in',
        user_id: data.actor_id ?? data.user_id ?? 'unknown',
        method: data.metadata?.method ?? null,
        at: timestamp,
      };
    case 'webhook.test':
      return {
        type: 'webhook_test',
        user_id: data.actor_id ?? 'system',
        at: timestamp,
      };
    default:
      return null;
  }
}

async function forwardMarketingEvent(item, deliveryId, sourceEvent) {
  const record = {
    id: randomUUID(),
    deliveryId,
    sourceEvent,
    payload: item,
    destination: FORWARD_URL || 'local-mock-crm',
    forwardedStatus: 'recorded_locally',
    recordedAt: new Date().toISOString(),
  };

  if (FORWARD_URL) {
    try {
      const headers = { 'Content-Type': 'application/json' };
      if (FORWARD_TOKEN) headers.Authorization = `Bearer ${FORWARD_TOKEN}`;
      const res = await fetch(FORWARD_URL, {
        method: 'POST',
        headers,
        body: JSON.stringify(item),
      });
      record.forwardedStatus = `http_${res.status}`;
    } catch (error) {
      record.forwardedStatus = `failed:${error.message}`;
    }
  }

  crmEvents.unshift(record);
  if (crmEvents.length > 50) crmEvents.length = 50;
  logFlowStep('crm.forwarded', {
    sourceEvent,
    type: item.type,
    destination: record.destination,
    status: record.forwardedStatus,
    docs: 'https://docs.lumoauth.dev/integrations/analytics-and-crm',
  });
}

// ── Express application ──────────────────────────────────────────────────────
export function createApp() {
  const app = express();

  // CORS for local storefront development.
  app.use((req, res, next) => {
    const origin = req.get('Origin');
    if (origin && origin === new URL(WEB_URL).origin) {
      res.set('Access-Control-Allow-Origin', origin);
      res.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      res.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    }
    if (req.method === 'OPTIONS') return res.status(204).end();
    return next();
  });

  // 1. Webhook endpoint MUST be mounted before express.json() so HMAC verifies raw bytes.
  app.post('/webhooks/lumoauth', express.raw({ type: 'application/json' }), (req, res) => {
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from(String(req.body ?? ''), 'utf8');
    const sigHeader = req.get('X-LumoAuth-Signature');
    const prevSigHeader = req.get('X-LumoAuth-Signature-Previous');

    let deliveryId = null;
    let verifiedMode = 'hmac';

    if (sigHeader) {
      deliveryId =
        verifyWebhookSignature(sigHeader, rawBody, WEBHOOK_SECRET) ??
        verifyWebhookSignature(prevSigHeader, rawBody, WEBHOOK_SECRET);
      if (!deliveryId) {
        logFlowStep('webhook.rejected', { reason: 'invalid_signature' });
        return res.status(401).json({ error: 'invalid_signature' });
      }
    } else if (ALLOW_UNSIGNED_WEBHOOKS) {
      deliveryId = req.get('X-LumoAuth-Delivery') || `unsigned-${randomUUID()}`;
      verifiedMode = 'unsigned_tunnel';
    } else {
      logFlowStep('webhook.rejected', { reason: 'missing_signature' });
      return res.status(401).json({ error: 'missing_signature' });
    }

    const eventName = req.get('X-LumoAuth-Event') || 'unknown';
    if (seenDeliveries.has(deliveryId)) {
      logFlowStep('webhook.repeat', { event: eventName, deliveryId });
      return res.status(200).json({ received: true, duplicate: true });
    }
    seenDeliveries.add(deliveryId);

    // Respond within 5 seconds so LumoAuth marks the delivery succeeded.
    res.status(200).json({ received: true, deliveryId });

    setImmediate(() => {
      let parsed = {};
      try {
        parsed = JSON.parse(rawBody.toString('utf8'));
      } catch {
        parsed = {};
      }
      webhookLog.unshift({
        deliveryId,
        event: eventName,
        verifiedMode,
        receivedAt: new Date().toISOString(),
        summary: {
          targetId: parsed?.data?.target_id ?? parsed?.target_id ?? null,
          actorId: parsed?.data?.actor_id ?? parsed?.actor_id ?? null,
        },
      });
      if (webhookLog.length > 50) webhookLog.length = 50;

      logFlowStep('webhook.accepted', {
        event: eventName,
        deliveryId,
        verifiedMode,
        docs: 'https://docs.lumoauth.dev/user-guide/integrations/webhooks',
      });

      const marketingEvent = buildMarketingEvent(eventName, parsed);
      if (marketingEvent) {
        void forwardMarketingEvent(marketingEvent, deliveryId, eventName);
      }
    });
  });

  app.use(express.json());

  // 2. Health & configuration status.
  app.get('/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'sundry-orders-api',
      lumoConfigured: Boolean(LUMOAUTH_ORG_ID),
      adminKeyConfigured: Boolean(LUMOAUTH_API_KEY),
      webhookSecretConfigured: Boolean(WEBHOOK_SECRET),
      allowUnsignedWebhooks: ALLOW_UNSIGNED_WEBHOOKS,
      counts: {
        products: PRODUCTS.length,
        orders: orders.size,
        webhooksReceived: webhookLog.length,
        crmEventsForwarded: crmEvents.length,
      },
    });
  });

  // 3. Product catalogue.
  app.get('/products', (_req, res) => {
    res.json({ products: PRODUCTS });
  });

  // 4. Create a guest order at checkout and ensure a passwordless LumoAuth user exists.
  app.post('/orders/guest', async (req, res) => {
    const rawEmail = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];

    if (!rawEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
      return res.status(400).json({ error: 'invalid_email', message: 'Enter a valid email address.' });
    }
    if (rawItems.length === 0) {
      return res.status(400).json({ error: 'empty_basket', message: 'Add at least one item before checking out.' });
    }

    const lineItems = [];
    let totalCents = 0;
    for (const entry of rawItems) {
      const product = PRODUCTS_BY_SKU.get(String(entry?.sku ?? ''));
      const quantity = Math.max(1, Math.min(20, Math.floor(Number(entry?.quantity ?? 1))));
      if (!product) {
        return res.status(400).json({ error: 'unknown_sku', message: `Unknown item: ${entry?.sku}` });
      }
      const lineTotalCents = product.priceCents * quantity;
      totalCents += lineTotalCents;
      lineItems.push({
        sku: product.sku,
        name: product.name,
        unitPriceCents: product.priceCents,
        quantity,
        lineTotalCents,
      });
    }

    const orderId = `ORD-${randomBytes(3).toString('hex').toUpperCase()}`;
    const guestClaimToken = randomBytes(16).toString('base64url');
    const order = {
      id: orderId,
      email: rawEmail,
      customerId: null,
      status: 'pending_verification',
      guestClaimToken,
      items: lineItems,
      totalCents,
      currency: 'USD',
      createdAt: new Date().toISOString(),
      linkedAt: null,
    };
    orders.set(orderId, order);

    // Provision a passwordless account when Admin API credentials are present.
    // Never reveal in the response whether the email already had an account.
    const accountSync = await ensureShopperAccount(rawEmail).catch((error) => {
      logFlowStep('shopper.provision.exception', { message: error.message });
      return { provisioned: false, reason: 'network_error' };
    });

    logFlowStep('order.guest.created', {
      orderId,
      itemCount: lineItems.length,
      totalCents,
      accountProvisioned: accountSync.provisioned,
    });

    return res.status(201).json({
      order: formatOrderForClient(order),
      guestClaimToken,
      accountReady: accountSync.provisioned,
    });
  });

  // 5. Link a guest order to the signed-in customer after magic-link or social sign-in.
  app.post('/orders/:id/claim', requireBearerShopper, (req, res) => {
    const order = orders.get(req.params.id);
    if (!order) {
      return res.status(404).json({ error: 'order_not_found' });
    }
    if (order.customerId && order.customerId !== req.shopper.sub) {
      return res.status(403).json({ error: 'order_belongs_to_another_customer' });
    }

    const providedToken = typeof req.body?.guestClaimToken === 'string' ? req.body.guestClaimToken : '';
    const emailMatches = Boolean(req.shopper.email) && req.shopper.email === order.email;
    const tokenMatches = Boolean(providedToken) && providedToken === order.guestClaimToken;

    if (!emailMatches && !tokenMatches) {
      return res.status(403).json({
        error: 'claim_mismatch',
        message: 'Sign in with the email address that placed this order to claim it.',
      });
    }

    if (!order.customerId) {
      order.customerId = req.shopper.sub;
      order.status = 'confirmed';
      order.linkedAt = new Date().toISOString();
    }

    logFlowStep('order.claimed', {
      orderId: order.id,
      customerId: req.shopper.sub,
      verificationMethod: req.shopper.verificationMethod,
    });

    return res.json({
      order: formatOrderForClient(order),
      verificationMethod: req.shopper.verificationMethod,
    });
  });

  // 6. List orders belonging to the signed-in shopper (also auto-attaching verified-email guest orders).
  app.get('/orders', requireBearerShopper, (req, res) => {
    const customerOrders = [];
    for (const order of orders.values()) {
      if (order.customerId === req.shopper.sub) {
        customerOrders.push(formatOrderForClient(order));
      } else if (!order.customerId && req.shopper.email && order.email === req.shopper.email) {
        order.customerId = req.shopper.sub;
        order.status = 'confirmed';
        order.linkedAt = new Date().toISOString();
        customerOrders.push(formatOrderForClient(order));
      }
    }
    customerOrders.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    return res.json({
      customerId: req.shopper.sub,
      verificationMethod: req.shopper.verificationMethod,
      orders: customerOrders,
    });
  });

  // 7. Inspect received webhooks and forwarded mock marketing/CRM events.
  app.get('/crm/events', (_req, res) => {
    res.json({
      webhooks: webhookLog,
      crmEvents,
    });
  });

  return app;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const app = createApp();
  app.listen(PORT, () => {
    console.log(`Sundry Orders API listening on http://localhost:${PORT}`);
    console.log(`  Health:   http://localhost:${PORT}/health`);
    console.log(`  Webhooks: http://localhost:${PORT}/webhooks/lumoauth`);
    console.log(`  CRM log:  http://localhost:${PORT}/crm/events`);
  });
}
