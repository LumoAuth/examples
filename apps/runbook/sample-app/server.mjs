// Runbook target customer application (Acme Logistics Portal).
//
// The coding agent writes LUMOAUTH_CLIENT_ID, LUMOAUTH_CLIENT_SECRET and
// LUMOAUTH_WEBHOOK_SECRET into .env after creating the organization's
// application, three roles and webhook through the LumoAuth MCP server.
//
// This Express 5 server provides:
//   - GET  /                        First-run setup check, verification dashboard & "How this works" panel
//   - GET  /auth/login|callback|logout  Real sign-in via @lumoauth/express (mounted once configured)
//   - GET  /api/me                  Protected route via requireAuth() returning user + decoded JWT claims
//   - GET  /api/verify              Live onboarding check against checklist/customer-spec.json
//   - GET  /audit                   Queries recent mcp.management.tool_call events from LumoAuth Audit Logs
//   - POST /webhooks/lumoauth       HMAC-SHA256 verified receiver for user.created & organization.member.added
//   - POST /api/webhooks/test-local Local self-test signing a sample webhook with LUMOAUTH_WEBHOOK_SECRET
//   - GET  /api/health              Health check for Docker Compose and e2e tests

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import session from 'express-session';
import cookieParser from 'cookie-parser';
import { lumoAuthMiddleware, requireAuth } from '@lumoauth/express';
import { APP_ROOT, createAdminClient, loadEnv } from '../seed/admin.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
loadEnv([path.join(__dirname, '.env'), path.join(APP_ROOT, '.env')]);

const spec = JSON.parse(fs.readFileSync(path.join(APP_ROOT, 'checklist', 'customer-spec.json'), 'utf8'));
const MAX_WEBHOOK_AGE_SECONDS = 300;
const FALLBACK_SESSION_SECRET = randomBytes(32).toString('hex');

function readConfig(env = process.env) {
  const port = Number(env.PORT || 3000);
  const baseUrl = (env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
  const orgId = (env.LUMOAUTH_ORG_ID || '').trim();
  const clientId = (env.LUMOAUTH_CLIENT_ID || '').trim();
  const clientSecret = (env.LUMOAUTH_CLIENT_SECRET || '').trim();
  const webhookUrl = (env.WEBHOOK_URL || '').trim();
  const webhookSecret = (env.LUMOAUTH_WEBHOOK_SECRET || '').trim();
  const apiKey = (env.LUMOAUTH_API_KEY || '').trim();
  const appUrl = (env.APP_URL || `http://localhost:${port}`).replace(/\/+$/, '');
  const customerName = (env.CUSTOMER_NAME || spec.customer.name).trim();
  const customerDomain = (env.CUSTOMER_DOMAIN || spec.customer.domain).trim();
  const rawSessionSecret = (env.SESSION_SECRET || '').trim();
  const hasRealSessionSecret = Boolean(rawSessionSecret && !rawSessionSecret.startsWith('replace-with-'));

  const portalBase = orgId
    ? `${baseUrl}/orgs/${encodeURIComponent(orgId)}/portal`
    : `${baseUrl}/orgs/<org>/portal`;

  const envItems = [
    {
      name: 'LUMOAUTH_URL',
      required: true,
      present: Boolean(baseUrl),
      valuePreview: baseUrl,
      source: 'Developer (.env)',
      portalLabel: 'Regional LumoAuth host',
      portalUrl: `${baseUrl}/`,
      description: 'US host https://app.lumoauth.dev or EU host https://eu.app.lumoauth.dev.',
    },
    {
      name: 'LUMOAUTH_ORG_ID',
      required: true,
      present: Boolean(orgId),
      valuePreview: orgId || null,
      source: 'Developer (.env)',
      portalLabel: 'Organization portal',
      portalUrl: `${portalBase}/`,
      description: 'Short name (slug) of your sandbox organization.',
    },
    {
      name: 'LUMOAUTH_CLIENT_ID',
      required: true,
      present: Boolean(clientId),
      valuePreview: clientId || null,
      source: 'Coding agent (create_application)',
      portalLabel: 'Applications',
      portalUrl: `${portalBase}/applications`,
      description: 'OAuth client ID created by the coding agent through the LumoAuth MCP server.',
    },
    {
      name: 'LUMOAUTH_CLIENT_SECRET',
      required: true,
      present: Boolean(clientSecret),
      valuePreview: clientSecret ? `set (${clientSecret.length} chars, hidden)` : null,
      source: 'Coding agent (create_application)',
      portalLabel: 'Applications',
      portalUrl: `${portalBase}/applications`,
      description: 'One-time client secret for the confidential customer application.',
    },
    {
      name: 'WEBHOOK_URL',
      required: false,
      present: Boolean(webhookUrl),
      valuePreview: webhookUrl || null,
      source: 'Developer (.env)',
      portalLabel: 'Webhooks',
      portalUrl: `${portalBase}/integrations?section=webhooks`,
      description: 'Public HTTPS address of POST /webhooks/lumoauth, for example through a tunnel. Without it, the agent creates no webhook.',
    },
    {
      name: 'LUMOAUTH_WEBHOOK_SECRET',
      required: Boolean(webhookUrl),
      present: Boolean(webhookSecret),
      valuePreview: webhookSecret ? `set (${webhookSecret.length} chars, hidden)` : null,
      source: 'Coding agent (create_webhook)',
      portalLabel: 'Webhooks',
      portalUrl: `${portalBase}/integrations?section=webhooks`,
      description: 'One-time signing secret used to verify X-LumoAuth-Signature on webhook deliveries.',
    },
    {
      name: 'LUMOAUTH_API_KEY',
      required: false,
      present: Boolean(apiKey),
      valuePreview: apiKey ? `set (${apiKey.slice(0, 8)}…, hidden)` : null,
      source: 'Optional (portal API key)',
      portalLabel: 'API keys',
      portalUrl: `${portalBase}/settings/api-keys`,
      description: 'Optional read-only key (admin:audit:read, admin:clients:read, admin:roles:read, admin:webhooks:read, admin:users:read) for GET /audit and live verification.',
    },
    {
      name: 'SESSION_SECRET',
      required: false,
      present: hasRealSessionSecret,
      valuePreview: hasRealSessionSecret ? `set (${rawSessionSecret.length} chars, hidden)` : 'using ephemeral dev secret',
      source: 'Developer (.env)',
      portalLabel: null,
      portalUrl: null,
      description: 'Random secret for signing express-session cookies.',
    },
  ];

  const missingRequired = envItems.filter((item) => item.required && !item.present);

  return {
    port,
    baseUrl,
    mcpUrl: `${baseUrl}/mcp`,
    orgId,
    clientId,
    clientSecret,
    webhookUrl,
    webhookSecret,
    apiKey,
    appUrl,
    customerName,
    customerDomain,
    sessionSecret: hasRealSessionSecret ? rawSessionSecret : FALLBACK_SESSION_SECRET,
    portalBase,
    envItems,
    missingRequired,
    authReady: Boolean(orgId && clientId),
    fullyConfigured: missingRequired.length === 0,
  };
}

/**
 * Decodes a JWT header and payload for display in the "How this works" panel.
 * Never returns the signature or raw token string.
 */
function decodeJwtForInspector(token) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    return { header, payload };
  } catch {
    return null;
  }
}

/**
 * Verifies a LumoAuth X-LumoAuth-Signature header (`kid=...,t=...,id=...,v1=...`).
 * Returns the delivery ID on success, or null when invalid or expired.
 */
export function verifyWebhookSignature(header, rawBody, secret, nowMs = Date.now()) {
  if (!header || !secret) return null;
  const fields = Object.fromEntries(
    header.split(',').map((field) => {
      const idx = field.indexOf('=');
      return idx === -1 ? [field.trim(), ''] : [field.slice(0, idx).trim(), field.slice(idx + 1).trim()];
    }),
  );
  if (!fields.t || !fields.id || !fields.v1) return null;
  const timestamp = Number(fields.t);
  if (!Number.isFinite(timestamp) || Math.abs(nowMs / 1000 - timestamp) > MAX_WEBHOOK_AGE_SECONDS) {
    return null;
  }
  const expected = createHmac('sha256', secret).update(`${fields.t}.${fields.id}.`).update(rawBody).digest();
  let given;
  try {
    given = Buffer.from(fields.v1, 'hex');
  } catch {
    return null;
  }
  return given.length === expected.length && timingSafeEqual(given, expected) ? fields.id : null;
}

/**
 * Creates a valid LumoAuth webhook signature header for local verification tests.
 */
export function signWebhookPayload(rawBody, secret, { deliveryId, timestamp = Math.floor(Date.now() / 1000) } = {}) {
  const id = deliveryId || `dlv_${randomBytes(8).toString('hex')}`;
  const v1 = createHmac('sha256', secret).update(`${timestamp}.${id}.`).update(rawBody).digest('hex');
  return {
    deliveryId: id,
    timestamp,
    header: `kid=local-test,t=${timestamp},id=${id},v1=${v1}`,
  };
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch]));
}

function isLoopback(url) {
  try {
    return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname);
  } catch {
    return false;
  }
}

export function createApp(env = process.env) {
  const config = readConfig(env);
  const app = express();

  const seenDeliveries = new Set();
  const webhookLog = [];
  const runtimeSteps = [];

  function pushRuntimeStep(step) {
    runtimeSteps.push({
      id: `rt-${Date.now()}-${runtimeSteps.length + 1}`,
      timestamp: new Date().toISOString(),
      ...step,
    });
    if (runtimeSteps.length > 20) runtimeSteps.shift();
  }

  // Webhook route MUST mount before express.json() so raw request bytes stay intact
  // for HMAC-SHA256 verification.
  app.post('/webhooks/lumoauth', express.raw({ type: 'application/json' }), (req, res) => {
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from(String(req.body ?? ''), 'utf8');
    const sigHeader = req.get('X-LumoAuth-Signature');
    const prevSigHeader = req.get('X-LumoAuth-Signature-Previous');
    const eventName = req.get('X-LumoAuth-Event') || 'unknown';

    let deliveryId = null;
    if (sigHeader) {
      deliveryId =
        verifyWebhookSignature(sigHeader, rawBody, config.webhookSecret) ??
        verifyWebhookSignature(prevSigHeader, rawBody, config.webhookSecret);
      if (!deliveryId) {
        pushRuntimeStep({
          title: `Rejected webhook delivery (${eventName})`,
          state: 'failed',
          request: { method: 'POST', url: '/webhooks/lumoauth' },
          status: 401,
          error: 'Signature verification failed for X-LumoAuth-Signature.',
          docsHref: 'https://docs.lumoauth.dev/user-guide/integrations/webhooks',
        });
        return res.status(401).json({ error: 'invalid_signature' });
      }
    } else {
      pushRuntimeStep({
        title: `Rejected unsigned webhook (${eventName})`,
        state: 'failed',
        request: { method: 'POST', url: '/webhooks/lumoauth' },
        status: 401,
        error: 'Missing X-LumoAuth-Signature header.',
        docsHref: 'https://docs.lumoauth.dev/user-guide/integrations/webhooks',
      });
      return res.status(401).json({ error: 'missing_signature' });
    }

    const duplicate = seenDeliveries.has(deliveryId);
    seenDeliveries.add(deliveryId);
    if (seenDeliveries.size > 1000) seenDeliveries.delete(seenDeliveries.values().next().value);

    let payload = {};
    try {
      payload = JSON.parse(rawBody.toString('utf8'));
    } catch {
      payload = { rawLength: rawBody.length };
    }

    const record = {
      deliveryId,
      event: eventName,
      duplicate,
      receivedAt: new Date().toISOString(),
      target: payload?.data?.email || payload?.data?.target_id || payload?.data?.userId || payload?.tenant || null,
    };
    webhookLog.unshift(record);
    if (webhookLog.length > 25) webhookLog.pop();

    pushRuntimeStep({
      title: duplicate ? `Ignored duplicate webhook (${eventName})` : `Verified signed webhook (${eventName})`,
      state: 'done',
      request: { method: 'POST', url: '/webhooks/lumoauth' },
      status: 200,
      note: duplicate
        ? `Delivery ${deliveryId} was already processed; returned 200 so LumoAuth stops retrying.`
        : `Verified HMAC-SHA256 signature on delivery ${deliveryId} for event ${eventName}.`,
      docsHref: 'https://docs.lumoauth.dev/user-guide/integrations/webhooks',
    });

    return res.json({ received: true, deliveryId, duplicate, event: eventName });
  });

  // Everything below shows organization data (client ID, audit entries, deliveries) to the
  // developer, so it answers only on this computer. Only the webhook receiver above may be
  // published. The Host check also stops DNS rebinding from a website in the same browser.
  app.use((req, res, next) => {
    // A tunnel can rewrite the Host header, but it adds a forwarding header.
    const forwarded = ['forwarded', 'x-forwarded-for', 'x-forwarded-host'].some((name) => req.get(name));
    const local = !forwarded && isLoopback(config.appUrl) && isLoopback(`http://${req.get('host')}`);
    if (!local) return res.status(404).json({ error: 'not_found' });
    const origin = req.get('origin');
    if (req.method !== 'GET' && req.method !== 'HEAD' && origin !== new URL(config.appUrl).origin) {
      return res.status(403).json({ error: 'wrong_origin' });
    }
    next();
  });

  app.use(cookieParser());
  app.use(express.json());
  app.use(
    session({
      secret: config.sessionSecret,
      resave: false,
      saveUninitialized: false,
      cookie: {
        httpOnly: true,
        sameSite: 'lax',
        secure: env.NODE_ENV === 'production' || config.appUrl.startsWith('https:'),
      },
    }),
  );

  const signOutOrigins = new Set([
    new URL(config.appUrl).origin,
    ...(env.SIGNOUT_ALLOWED_ORIGINS || '')
      .split(',')
      .map((o) => o.trim().replace(/\/+$/, ''))
      .filter(Boolean),
  ]);

  if (config.authReady) {
    app.use(
      lumoAuthMiddleware({
        baseUrl: config.baseUrl,
        organization: config.orgId,
        clientId: config.clientId,
        clientSecret: config.clientSecret || undefined,
        postLogoutRedirect: `${config.appUrl}/`,
        logoutAllowedOrigins: Array.from(signOutOrigins),
      }),
    );
  } else {
    app.get('/auth/login', (_req, res) => res.redirect('/?setup=missing-client'));
    app.get('/auth/logout', (_req, res) => res.redirect('/'));
  }

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      app: 'runbook-sample-app',
      customer: config.customerName,
      authReady: config.authReady,
      fullyConfigured: config.fullyConfigured,
      missingCount: config.missingRequired.length,
    });
  });

  // Protected user endpoint via @lumoauth/express requireAuth().
  if (config.authReady) {
    app.get('/api/me', requireAuth(), (req, res) => {
      const tokens = req.session?.__lumoAuth?.tokens;
      const decodedIdToken = decodeJwtForInspector(tokens?.id_token);
      const decodedAccessToken = decodeJwtForInspector(tokens?.access_token);
      res.json({
        user: req.user,
        tokenType: req.lumoAuth?.tokenType ?? 'Bearer',
        scope: tokens?.scope ?? null,
        decodedToken: decodedIdToken ?? decodedAccessToken,
      });
    });
  } else {
    app.get('/api/me', (_req, res) => {
      res.status(503).json({
        error: 'configuration_incomplete',
        message: 'Ask your coding agent to run checklist/ONBOARDING_CHECKLIST.md first.',
        missing: config.missingRequired.map((m) => m.name),
      });
    });
  }

  // Returns recent signed webhook deliveries recorded in memory.
  app.get('/api/webhooks', (_req, res) => {
    res.json({
      configured: Boolean(config.webhookSecret),
      endpoint: `${config.appUrl}/webhooks/lumoauth`,
      subscribedEvents: spec.webhook.events,
      deliveries: webhookLog,
    });
  });

  // Self-test endpoint: signs a realistic user.created webhook with LUMOAUTH_WEBHOOK_SECRET
  // and dispatches it through our own HMAC verifier so the developer can test immediately.
  app.post('/api/webhooks/test-local', async (req, res) => {
    if (!config.webhookSecret) {
      return res.status(400).json({
        error: 'missing_webhook_secret',
        message: 'Set LUMOAUTH_WEBHOOK_SECRET first (created by create_webhook via MCP).',
        portalUrl: `${config.portalBase}/integrations?section=webhooks`,
      });
    }
    const event = req.body?.event === 'organization.member.added' ? 'organization.member.added' : 'user.created';
    const payload = JSON.stringify({
      event,
      timestamp: new Date().toISOString(),
      tenant: config.orgId || 'northwind-sandbox',
      data: {
        email: spec.firstAdministrator.email,
        name: spec.firstAdministrator.name,
        role: spec.firstAdministrator.roleSlug,
        source: 'local-verification-test',
      },
    });
    const rawBody = Buffer.from(payload, 'utf8');
    const signed = signWebhookPayload(rawBody, config.webhookSecret);

    // Verify using the exact same verification function and record the delivery.
    const verifiedId = verifyWebhookSignature(signed.header, rawBody, config.webhookSecret);
    if (!verifiedId) {
      return res.status(500).json({ error: 'self_test_failed' });
    }
    seenDeliveries.add(verifiedId);
    const entry = {
      deliveryId: verifiedId,
      event,
      duplicate: false,
      receivedAt: new Date().toISOString(),
      target: spec.firstAdministrator.email,
    };
    webhookLog.unshift(entry);
    if (webhookLog.length > 25) webhookLog.pop();

    pushRuntimeStep({
      title: `Tested local signed webhook (${event})`,
      state: 'done',
      request: { method: 'POST', url: '/webhooks/lumoauth' },
      status: 200,
      note: `Signed with LUMOAUTH_WEBHOOK_SECRET and verified HMAC-SHA256 delivery ${verifiedId}.`,
      docsHref: 'https://docs.lumoauth.dev/user-guide/integrations/webhooks',
    });

    return res.json({ ok: true, delivery: entry });
  });

  // GET /audit — queries recent MCP-attributed audit log entries from LumoAuth.
  app.get('/audit', async (req, res) => {
    const eventType = typeof req.query.eventType === 'string' && req.query.eventType.trim()
      ? req.query.eventType.trim()
      : 'mcp.management.tool_call';
    const statusFilter = typeof req.query.status === 'string' && ['success', 'failure'].includes(req.query.status)
      ? req.query.status
      : null;
    const limit = Math.min(Math.max(Number(req.query.limit || 15) || 15, 1), 50);

    const portalAuditUrl = `${config.portalBase}/audit-logs`;
    const portalKeysUrl = `${config.portalBase}/settings/api-keys`;

    if (!config.orgId || !config.apiKey) {
      const step = {
        id: 'audit-unconfigured',
        title: 'Query MCP-attributed audit logs',
        state: 'pending',
        request: {
          method: 'GET',
          url: `${config.baseUrl}/orgs/${config.orgId || '<org>'}/api/v1/admin/audit-logs?eventType=${encodeURIComponent(eventType)}`,
        },
        note: 'Set a read-only LUMOAUTH_API_KEY (scope admin:audit:read) to read audit entries here, or open Audit logs in the portal.',
        docsHref: 'https://docs.lumoauth.dev/mcp-server/access#audit-log',
      };
      return res.json({
        configured: false,
        organization: config.orgId || null,
        eventType,
        total: 0,
        entries: [],
        portalAuditUrl,
        portalKeysUrl,
        docsHref: 'https://docs.lumoauth.dev/mcp-server/access#audit-log',
        trace: step,
      });
    }

    const params = new URLSearchParams({ limit: String(limit) });
    if (eventType !== 'all') params.set('eventType', eventType);
    if (statusFilter) params.set('status', statusFilter);

    const reqPath = `/admin/audit-logs?${params.toString()}`;
    const admin = createAdminClient({
      url: config.baseUrl,
      orgId: config.orgId,
      apiKey: config.apiKey,
    });
    const fullUrl = `${admin.api}${reqPath}`;

    try {
      const listAnswer = await admin.call('GET', reqPath);
      const rawEntries = listAnswer?.data ?? [];

      // Enrich up to 5 latest entries with detail lookup so clientId, statusReason and context show.
      const entries = await Promise.all(
        rawEntries.map(async (entry, idx) => {
          let detail = null;
          if (idx < 5 && entry.id !== undefined) {
            try {
              const d = await admin.call('GET', `/admin/audit-logs/${encodeURIComponent(entry.id)}`);
              detail = d?.data ?? null;
            } catch {
              detail = null;
            }
          }
          const ctx = detail?.context ?? {};
          return {
            id: entry.id,
            createdAt: entry.createdAt,
            eventType: entry.eventType,
            status: entry.status ?? 'unknown',
            statusReason: detail?.statusReason ?? null,
            actorName: entry.actorName ?? detail?.initiatedBy ?? null,
            actorId: entry.actorId ?? null,
            targetType: entry.targetType ?? null,
            targetName: entry.targetName ?? entry.targetId ?? ctx.tool ?? null,
            clientId: detail?.clientId ?? ctx.oauth_client_id ?? null,
            application: ctx.application ?? null,
            fields: Array.isArray(ctx.fields) ? ctx.fields : [],
            message: entry.message ?? null,
            durationMs: detail?.durationMs ?? null,
          };
        }),
      );

      const step = {
        id: `audit-${Date.now()}`,
        title: `Loaded ${entries.length} audit log entry(ies) (${eventType})`,
        state: 'done',
        request: { method: 'GET', url: fullUrl },
        status: 200,
        note: 'Each mcp.management.tool_call entry names the developer, the MCP connection, the tool and whether it succeeded or was refused.',
        docsHref: 'https://docs.lumoauth.dev/mcp-server/access#audit-log',
      };
      pushRuntimeStep(step);

      return res.json({
        configured: true,
        organization: config.orgId,
        eventType,
        total: listAnswer?.meta?.total ?? listAnswer?.pagination?.total ?? entries.length,
        entries,
        portalAuditUrl,
        portalKeysUrl,
        docsHref: 'https://docs.lumoauth.dev/mcp-server/access#audit-log',
        trace: step,
      });
    } catch (err) {
      const step = {
        id: `audit-err-${Date.now()}`,
        title: 'Query MCP-attributed audit logs',
        state: 'failed',
        request: { method: 'GET', url: fullUrl },
        status: err.status ?? 502,
        error: err.message,
        docsHref: 'https://docs.lumoauth.dev/user-guide/compliance/audit-logs',
      };
      pushRuntimeStep(step);
      return res.status(err.status && err.status >= 400 && err.status < 600 ? err.status : 502).json({
        configured: true,
        organization: config.orgId,
        eventType,
        total: 0,
        entries: [],
        error: err.message,
        portalAuditUrl,
        portalKeysUrl,
        trace: step,
      });
    }
  });

  // GET /api/verify — live configuration + resource verification for the UI and How this works panel.
  app.get('/api/verify', async (req, res) => {
    const live = req.query.live === '1';
    const steps = [];

    steps.push({
      id: 'step-env',
      title: 'Check .env settings written by the coding agent',
      state: config.fullyConfigured ? 'done' : 'failed',
      note: config.fullyConfigured
        ? `All ${config.envItems.filter((i) => i.required).length} required onboarding settings are present for ${config.customerName}.`
        : `Missing: ${config.missingRequired.map((m) => m.name).join(', ')}.`,
      error: config.fullyConfigured ? undefined : 'Hand checklist/ONBOARDING_CHECKLIST.md to your coding agent to populate .env.',
      docsHref: 'https://docs.lumoauth.dev/mcp-server',
    });

    const checks = {
      mcpDiscovery: null,
      oidcDiscovery: null,
      application: null,
      roles: null,
      webhook: null,
    };

    if (live) {
      const prmUrl = `${config.baseUrl}/.well-known/oauth-protected-resource/mcp`;
      try {
        const r = await fetch(prmUrl, { headers: { Accept: 'application/json' } });
        const data = r.ok ? await r.json() : null;
        checks.mcpDiscovery = { ok: r.ok, status: r.status, resource: data?.resource ?? null };
        steps.push({
          id: 'step-prm',
          title: 'Discover LumoAuth MCP server (RFC 9728)',
          state: r.ok ? 'done' : 'failed',
          request: { method: 'GET', url: prmUrl },
          status: r.status,
          note: r.ok ? `Protected resource metadata confirmed ${data?.resource ?? config.mcpUrl}.` : undefined,
          error: r.ok ? undefined : `MCP discovery answered HTTP ${r.status}.`,
          docsHref: 'https://docs.lumoauth.dev/mcp-server/access#for-client-developers',
        });
      } catch (err) {
        checks.mcpDiscovery = { ok: false, error: err.message };
        steps.push({
          id: 'step-prm',
          title: 'Discover LumoAuth MCP server (RFC 9728)',
          state: 'failed',
          request: { method: 'GET', url: prmUrl },
          error: err.message,
          docsHref: 'https://docs.lumoauth.dev/mcp-server/access#for-client-developers',
        });
      }

      if (config.orgId) {
        const oidcUrl = `${config.baseUrl}/orgs/${encodeURIComponent(config.orgId)}/api/v1/.well-known/openid-configuration`;
        try {
          const r = await fetch(oidcUrl, { headers: { Accept: 'application/json' } });
          const data = r.ok ? await r.json() : null;
          checks.oidcDiscovery = { ok: r.ok, status: r.status, issuer: data?.issuer ?? null };
          steps.push({
            id: 'step-oidc',
            title: `Verify sandbox organization "${config.orgId}"`,
            state: r.ok ? 'done' : 'failed',
            request: { method: 'GET', url: oidcUrl },
            status: r.status,
            note: r.ok ? `OIDC issuer confirmed: ${data?.issuer}.` : undefined,
            error: r.ok ? undefined : `Organization "${config.orgId}" answered HTTP ${r.status}.`,
            docsHref: 'https://docs.lumoauth.dev/mcp-server',
          });
        } catch (err) {
          checks.oidcDiscovery = { ok: false, error: err.message };
          steps.push({
            id: 'step-oidc',
            title: `Verify sandbox organization "${config.orgId}"`,
            state: 'failed',
            request: { method: 'GET', url: oidcUrl },
            error: err.message,
            docsHref: 'https://docs.lumoauth.dev/mcp-server',
          });
        }
      }

      if (config.orgId && config.apiKey) {
        const admin = createAdminClient({ url: config.baseUrl, orgId: config.orgId, apiKey: config.apiKey });

        try {
          const clients = await admin.list('/admin/clients');
          const matched = clients.find((c) => config.clientId ? c.clientId === config.clientId : c.name === spec.application.name);
          checks.application = matched
            ? { ok: true, clientId: matched.clientId, name: matched.name, isConfidential: matched.isConfidential }
            : { ok: false, expected: spec.application.name };
          steps.push({
            id: 'step-app',
            title: `Verify application "${spec.application.name}"`,
            state: matched ? 'done' : 'failed',
            request: { method: 'GET', url: `${admin.api}/admin/clients` },
            status: 200,
            note: matched ? `Found ${matched.name} (${matched.clientId}).` : undefined,
            error: matched ? undefined : `Application "${spec.application.name}" not found yet.`,
            docsHref: 'https://docs.lumoauth.dev/mcp-server/tools',
          });
        } catch (err) {
          checks.application = { ok: false, error: err.message };
          steps.push({
            id: 'step-app',
            title: 'Verify customer application',
            state: 'failed',
            request: { method: 'GET', url: `${admin.api}/admin/clients` },
            status: err.status,
            error: err.message,
            docsHref: 'https://docs.lumoauth.dev/mcp-server/tools',
          });
        }

        try {
          const roles = await admin.list('/admin/roles');
          const foundSlugs = new Set(roles.map((r) => r.slug));
          const expectedSlugs = spec.roles.map((r) => r.slug);
          const missing = expectedSlugs.filter((s) => !foundSlugs.has(s));
          checks.roles = { ok: missing.length === 0, expected: expectedSlugs, missing };
          steps.push({
            id: 'step-roles',
            title: 'Verify three customer roles',
            state: missing.length === 0 ? 'done' : 'failed',
            request: { method: 'GET', url: `${admin.api}/admin/roles` },
            status: 200,
            note: missing.length === 0 ? `Found ${expectedSlugs.join(', ')}.` : undefined,
            error: missing.length > 0 ? `Missing roles: ${missing.join(', ')}.` : undefined,
            docsHref: 'https://docs.lumoauth.dev/mcp-server/tools',
          });
        } catch (err) {
          checks.roles = { ok: false, error: err.message };
          steps.push({
            id: 'step-roles',
            title: 'Verify three customer roles',
            state: 'failed',
            request: { method: 'GET', url: `${admin.api}/admin/roles` },
            status: err.status,
            error: err.message,
            docsHref: 'https://docs.lumoauth.dev/mcp-server/tools',
          });
        }

        if (config.webhookUrl) try {
          const webhooks = await admin.list('/admin/webhooks');
          const matched = webhooks.find(
            (w) => w.url === config.webhookUrl && spec.webhook.events.every((ev) => (w.events ?? []).includes(ev)),
          );
          checks.webhook = matched
            ? { ok: true, id: matched.id, url: matched.url, events: matched.events }
            : { ok: false, expectedEvents: spec.webhook.events };
          steps.push({
            id: 'step-webhook',
            title: 'Verify customer onboarding webhook',
            state: matched ? 'done' : 'failed',
            request: { method: 'GET', url: `${admin.api}/admin/webhooks` },
            status: 200,
            note: matched ? `Webhook #${matched.id} subscribed to ${(matched.events ?? []).join(', ')}.` : undefined,
            error: matched ? undefined : `No webhook for ${config.webhookUrl} with the events ${spec.webhook.events.join(', ')}.`,
            docsHref: 'https://docs.lumoauth.dev/user-guide/integrations/webhooks',
          });
        } catch (err) {
          checks.webhook = { ok: false, error: err.message };
          steps.push({
            id: 'step-webhook',
            title: 'Verify customer onboarding webhook',
            state: 'failed',
            request: { method: 'GET', url: `${admin.api}/admin/webhooks` },
            status: err.status,
            error: err.message,
            docsHref: 'https://docs.lumoauth.dev/user-guide/integrations/webhooks',
          });
        }
      }
    }

    const tokens = req.session?.__lumoAuth?.tokens;
    const decodedToken = decodeJwtForInspector(tokens?.id_token) ?? decodeJwtForInspector(tokens?.access_token);

    if (req.user) {
      steps.push({
        id: 'step-session',
        title: `Signed in as ${req.user.email ?? req.user.sub}`,
        state: 'done',
        request: { method: 'GET', url: '/auth/callback' },
        status: 302,
        note: 'Verified sign-in through the OAuth application created by the coding agent.',
        decodedToken,
        docsHref: 'https://docs.lumoauth.dev/mcp-server',
      });
    } else {
      steps.push({
        id: 'step-session',
        title: 'Sign in through the new customer application',
        state: config.authReady ? 'pending' : 'failed',
        request: { method: 'GET', url: '/auth/login' },
        note: config.authReady
          ? 'Click "Sign in with LumoAuth" to verify the application end to end.'
          : 'Waiting for LUMOAUTH_ORG_ID and LUMOAUTH_CLIENT_ID in .env.',
        docsHref: 'https://docs.lumoauth.dev/mcp-server',
      });
    }

    res.json({
      customer: { name: config.customerName, domain: config.customerDomain },
      organization: config.orgId || null,
      mcpUrl: config.mcpUrl,
      portalBase: config.portalBase,
      fullyConfigured: config.fullyConfigured,
      authReady: config.authReady,
      envItems: config.envItems,
      expectedSpec: {
        application: spec.application,
        roles: spec.roles,
        webhook: spec.webhook,
        firstAdministrator: spec.firstAdministrator,
      },
      checks,
      user: req.user ?? null,
      steps: [...steps, ...runtimeSteps.slice(-6)],
    });
  });

  // Main verification dashboard with first-run setup check, live Audit Inspector,
  // webhook test console and collapsible "How this works" drawer.
  app.get('/', (req, res) => {
    const tokens = req.session?.__lumoAuth?.tokens;
    const decodedToken = decodeJwtForInspector(tokens?.id_token) ?? decodeJwtForInspector(tokens?.access_token);
    const initialState = {
      customer: { name: config.customerName, domain: config.customerDomain },
      organization: config.orgId || null,
      baseUrl: config.baseUrl,
      mcpUrl: config.mcpUrl,
      portalBase: config.portalBase,
      fullyConfigured: config.fullyConfigured,
      authReady: config.authReady,
      hasApiKey: Boolean(config.apiKey),
      hasWebhookSecret: Boolean(config.webhookSecret),
      envItems: config.envItems,
      spec: {
        application: spec.application,
        roles: spec.roles,
        webhook: spec.webhook,
        firstAdministrator: spec.firstAdministrator,
        mcpAccess: spec.mcpAccess,
      },
      user: req.user ?? null,
      decodedToken,
      deliveries: webhookLog,
      initialSteps: [
        {
          id: 'connect',
          title: 'Connect the coding agent to the LumoAuth MCP server',
          state: config.fullyConfigured ? 'done' : 'active',
          request: { method: 'GET', url: `${config.baseUrl}/.well-known/oauth-protected-resource/mcp` },
          note: 'This app marks the first three steps from .env only. The developer signs in and chooses None, Read, or Read and change for each area.',
          docsHref: 'https://docs.lumoauth.dev/mcp-server',
        },
        {
          id: 'whoami',
          title: 'Confirm organization and access with whoami',
          state: config.fullyConfigured ? 'done' : 'pending',
          request: { method: 'POST', url: config.mcpUrl },
          note: 'The agent verifies the sandbox organization and granted scopes before changing anything.',
          docsHref: 'https://docs.lumoauth.dev/mcp-server/tools',
        },
        {
          id: 'provision',
          title: 'Create application, 3 roles, webhook and first admin',
          state: config.fullyConfigured ? 'done' : 'pending',
          request: { method: 'POST', url: config.mcpUrl },
          note: 'Calls create_application, create_role (x3), create_webhook, create_user and send_password_reset, then writes .env.',
          docsHref: 'https://docs.lumoauth.dev/mcp-server/tools',
        },
        {
          id: 'refuse',
          title: 'Refuse changes outside granted areas or sign-in settings',
          state: 'pending',
          request: { method: 'POST', url: config.mcpUrl },
          note: 'Sign-in settings have no write tool. A write call outside chosen areas returns 403 insufficient_scope and writes a failure audit row.',
          docsHref: 'https://docs.lumoauth.dev/mcp-server/access#refused-calls',
        },
        {
          id: 'signin',
          title: req.user ? `Signed in as ${req.user.email ?? req.user.sub}` : 'Verify sign-in on this sample application',
          state: req.user ? 'done' : 'pending',
          request: { method: 'GET', url: req.user ? '/auth/callback' : '/auth/login' },
          status: req.user ? 302 : undefined,
          note: req.user
            ? 'Session established via @lumoauth/express using the credentials written by the agent.'
            : 'Sign in after the agent writes LUMOAUTH_CLIENT_ID and LUMOAUTH_CLIENT_SECRET into .env.',
          decodedToken,
          docsHref: 'https://docs.lumoauth.dev/mcp-server',
        },
        {
          id: 'audit',
          title: 'Inspect MCP-attributed entries in Audit logs',
          state: config.apiKey ? 'active' : 'pending',
          request: {
            method: 'GET',
            url: `${config.baseUrl}/orgs/${config.orgId || '<org>'}/api/v1/admin/audit-logs?eventType=mcp.management.tool_call`,
          },
          note: 'Every allowed and refused MCP tool call is recorded under the developer account and MCP connection.',
          docsHref: 'https://docs.lumoauth.dev/mcp-server/access#audit-log',
        },
      ],
    };

    const safeJson = JSON.stringify(initialState).replace(/</g, '\\u003c');

    res.type('html').send(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Runbook — ${escapeHtml(config.customerName)} Verification</title>
  <style>
    :root {
      --bg: #f8fafc;
      --card: #ffffff;
      --border: #e2e8f0;
      --text: #0f172a;
      --muted: #475569;
      --accent: #2563eb;
      --ok: #047857;
      --ok-bg: #ecfdf5;
      --warn: #b45309;
      --warn-bg: #fffbeb;
      --err: #b91c1c;
      --err-bg: #fef2f2;
      --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      --sans: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
    }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: var(--sans); background: var(--bg); color: var(--text); line-height: 1.5; }
    header { background: var(--card); border-bottom: 1px solid var(--border); padding: 14px 24px; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; }
    header h1 { margin: 0; font-size: 18px; }
    header p { margin: 2px 0 0; font-size: 13px; color: var(--muted); }
    .toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .btn { display: inline-flex; align-items: center; gap: 6px; padding: 7px 12px; border-radius: 8px; border: 1px solid var(--border); background: var(--card); color: var(--text); font-size: 13px; font-weight: 500; text-decoration: none; cursor: pointer; }
    .btn:hover { background: #f1f5f9; }
    .btn-primary { background: var(--accent); border-color: var(--accent); color: #fff; }
    .btn-primary:hover { background: #1d4ed8; }
    .layout { max-width: 1340px; margin: 0 auto; padding: 20px 24px 48px; display: grid; grid-template-columns: minmax(0, 1fr) 420px; gap: 20px; align-items: start; }
    .layout.panel-closed { grid-template-columns: minmax(0, 1fr); }
    @media (max-width: 1020px) { .layout { grid-template-columns: minmax(0, 1fr); } }
    .stack { display: grid; gap: 18px; }
    .card { background: var(--card); border: 1px solid var(--border); border-radius: 12px; overflow: hidden; }
    .card-hd { padding: 14px 18px; border-bottom: 1px solid var(--border); display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; }
    .card-hd h2 { margin: 0; font-size: 15px; }
    .card-bd { padding: 16px 18px; }
    .banner { padding: 14px 16px; border-radius: 10px; border: 1px solid; font-size: 13px; }
    .banner-ok { background: var(--ok-bg); border-color: #a7f3d0; color: #065f46; }
    .banner-warn { background: var(--warn-bg); border-color: #fde68a; color: #92400e; }
    .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 600; font-family: var(--mono); }
    .badge-ok { background: var(--ok-bg); color: var(--ok); }
    .badge-miss { background: var(--err-bg); color: var(--err); }
    .badge-opt { background: #f1f5f9; color: var(--muted); }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--border); vertical-align: top; }
    th { font-weight: 600; color: var(--muted); font-size: 12px; background: #f8fafc; }
    tr:last-child td { border-bottom: none; }
    code { font-family: var(--mono); font-size: 12px; background: #f1f5f9; padding: 1px 5px; border-radius: 4px; }
    pre { font-family: var(--mono); font-size: 11.5px; background: #0f172a; color: #e2e8f0; padding: 10px 12px; border-radius: 8px; overflow-x: auto; margin: 8px 0 0; }
    a { color: var(--accent); }
    .muted { color: var(--muted); font-size: 13px; }
    .htw-panel { position: sticky; top: 16px; }
    .htw-list { list-style: none; margin: 0; padding: 0; }
    .htw-step { padding: 12px 16px; border-bottom: 1px solid var(--border); display: grid; gap: 6px; font-size: 13px; }
    .htw-step:last-child { border-bottom: none; }
    .htw-step.pending { opacity: 0.65; }
    .htw-top { display: flex; align-items: flex-start; gap: 10px; }
    .htw-dot { width: 20px; height: 20px; border-radius: 999px; display: inline-flex; align-items: center; justify-content: center; font-size: 11px; font-weight: 700; flex-shrink: 0; margin-top: 1px; }
    .htw-dot.done { background: var(--ok-bg); color: var(--ok); }
    .htw-dot.failed { background: var(--err-bg); color: var(--err); }
    .htw-dot.active { background: #dbeafe; color: var(--accent); }
    .htw-dot.pending { background: #f1f5f9; color: var(--muted); }
    .htw-req { font-family: var(--mono); font-size: 11.5px; color: var(--muted); word-break: break-all; display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
    .htw-status-ok { color: var(--ok); font-weight: 600; }
    .htw-status-err { color: var(--err); font-weight: 600; }
    .htw-links { display: flex; flex-wrap: wrap; gap: 12px; font-size: 12px; }
    .htw-links button { background: none; border: none; padding: 0; color: var(--text); text-decoration: underline; cursor: pointer; font-size: 12px; }
    .grid-3 { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 12px; }
    .mini-box { border: 1px solid var(--border); border-radius: 8px; padding: 10px 12px; background: #f8fafc; font-size: 12.5px; }
  </style>
</head>
<body>
  <header>
    <div>
      <h1>Runbook &middot; ${escapeHtml(config.customerName)} Portal</h1>
      <p>Northwind Labs customer onboarding verification app &middot; Organization: <code>${escapeHtml(config.orgId || 'not-set')}</code></p>
    </div>
    <div class="toolbar">
      ${
        req.user
          ? `<span class="badge badge-ok">${escapeHtml(req.user.email ?? req.user.sub)}</span>
             <a class="btn" href="/api/me">Session JSON</a>
             <a class="btn" href="/auth/logout">Sign out</a>`
          : config.authReady
            ? `<a class="btn btn-primary" href="/auth/login">Sign in with LumoAuth</a>`
            : `<span class="badge badge-miss">Sign-in waiting on .env</span>`
      }
      <button type="button" class="btn" id="btn-verify">Run live verification</button>
      <button type="button" class="btn" id="btn-toggle-htw">Hide panel</button>
    </div>
  </header>

  <main class="layout" id="main-layout">
    <div class="stack">
      <!-- 1. First-run configuration check -->
      <section class="card" aria-labelledby="setup-heading">
        <div class="card-hd">
          <h2 id="setup-heading">1. First-run configuration check</h2>
          <span class="badge ${config.fullyConfigured ? 'badge-ok' : 'badge-miss'}">
            ${config.fullyConfigured ? 'All required .env settings present' : `${config.missingRequired.length} required setting(s) missing`}
          </span>
        </div>
        <div class="card-bd">
          ${
            config.fullyConfigured
              ? `<div class="banner banner-ok">
                   <strong>Ready to verify.</strong> Every setting required by <code>checklist/ONBOARDING_CHECKLIST.md</code> is present in <code>.env</code>. Sign in above, run live verification, or inspect the MCP audit log below.
                 </div>`
              : `<div class="banner banner-warn">
                   <strong>First run: hand the checklist to your coding agent.</strong> Connect <code>${escapeHtml(config.mcpUrl)}</code>, choose access per area, and pass <code>checklist/ONBOARDING_CHECKLIST.md</code> to your agent so it creates the application and three roles (and the webhook, when <code>WEBHOOK_URL</code> is set) and writes <code>.env</code>. You can also view or create any missing item in the portal links below.
                 </div>`
          }
          <table style="margin-top: 12px;">
            <thead>
              <tr><th>Variable</th><th>Status</th><th>Where it comes from</th><th>Portal link</th></tr>
            </thead>
            <tbody id="env-tbody"></tbody>
          </table>
        </div>
      </section>

      <!-- 2. Expected customer onboarding spec -->
      <section class="card" aria-labelledby="spec-heading">
        <div class="card-hd">
          <h2 id="spec-heading">2. Expected resources from checklist/customer-spec.json</h2>
          <a class="btn" href="${escapeHtml(config.portalBase)}/applications/mcp-connections" target="_blank" rel="noreferrer">Open MCP connections</a>
        </div>
        <div class="card-bd">
          <div class="grid-3">
            <div class="mini-box">
              <strong>Application</strong>
              <p class="muted" style="margin: 4px 0;">${escapeHtml(spec.application.name)} (confidential)</p>
              <code>${escapeHtml(spec.application.redirectUris[0])}</code>
            </div>
            <div class="mini-box">
              <strong>3 Customer Roles</strong>
              <p class="muted" style="margin: 4px 0;">${spec.roles.map((r) => `<code>${escapeHtml(r.slug)}</code>`).join(' ')}</p>
            </div>
            <div class="mini-box">
              <strong>Webhook + First Admin</strong>
              <p class="muted" style="margin: 4px 0;">${spec.webhook.events.map((e) => `<code>${escapeHtml(e)}</code>`).join(' ')}</p>
              <code>${escapeHtml(spec.firstAdministrator.email)}</code>
            </div>
          </div>
          <div id="live-check-results" style="margin-top: 12px;"></div>
        </div>
      </section>

      <!-- 3. MCP Audit Log Inspector (GET /audit) -->
      <section class="card" aria-labelledby="audit-heading">
        <div class="card-hd">
          <h2 id="audit-heading">3. MCP Audit Inspector (<code>GET /audit</code>)</h2>
          <div class="toolbar">
            <select id="audit-status" class="btn" aria-label="Filter audit status">
              <option value="">All outcomes</option>
              <option value="success">Success only</option>
              <option value="failure">Refused (failure) only</option>
            </select>
            <button type="button" class="btn" id="btn-audit">Refresh audit log</button>
            <a class="btn" href="${escapeHtml(config.portalBase)}/audit-logs" target="_blank" rel="noreferrer">Open in portal</a>
          </div>
        </div>
        <div class="card-bd" id="audit-body">
          <p class="muted">Loading recent <code>mcp.management.tool_call</code> entries…</p>
        </div>
      </section>

      <!-- 4. Signed webhook receiver -->
      <section class="card" aria-labelledby="webhook-heading">
        <div class="card-hd">
          <h2 id="webhook-heading">4. Webhook Receiver (<code>POST /webhooks/lumoauth</code>)</h2>
          <div class="toolbar">
            <button type="button" class="btn" id="btn-webhook-test" ${config.webhookSecret ? '' : 'disabled'}>Send local signed test</button>
            <a class="btn" href="${escapeHtml(config.portalBase)}/integrations?section=webhooks" target="_blank" rel="noreferrer">Portal webhooks</a>
          </div>
        </div>
        <div class="card-bd" id="webhook-body"></div>
      </section>
    </div>

    <!-- Interactive "How this works" panel -->
    <aside class="card htw-panel" id="htw-panel" aria-label="How this works">
      <div class="card-hd">
        <h2>How this works</h2>
        <button type="button" class="btn" id="btn-close-htw" aria-label="Hide the panel">Hide</button>
      </div>
      <ol class="htw-list" id="htw-list"></ol>
    </aside>
  </main>

  <script>
    const INITIAL = ${safeJson};
    let steps = INITIAL.initialSteps.slice();
    let expandedTokenId = null;

    function esc(s) {
      return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    function renderEnvTable() {
      const tbody = document.getElementById('env-tbody');
      tbody.innerHTML = INITIAL.envItems.map((item) => {
        const badgeClass = item.present ? 'badge-ok' : (item.required ? 'badge-miss' : 'badge-opt');
        const badgeText = item.present ? 'set' : (item.required ? 'missing' : 'optional');
        const link = item.portalUrl
          ? '<a href="' + esc(item.portalUrl) + '" target="_blank" rel="noreferrer">' + esc(item.portalLabel) + '</a>'
          : '<span class="muted">Local .env</span>';
        return '<tr>' +
          '<td><code>' + esc(item.name) + '</code><div class="muted">' + esc(item.description) + '</div></td>' +
          '<td><span class="badge ' + badgeClass + '">' + badgeText + '</span>' +
            (item.valuePreview ? '<div class="muted" style="font-family:var(--mono);font-size:11px;margin-top:4px;">' + esc(item.valuePreview) + '</div>' : '') +
          '</td>' +
          '<td>' + esc(item.source) + '</td>' +
          '<td>' + link + '</td>' +
        '</tr>';
      }).join('');
    }

    function renderHowThisWorks() {
      const list = document.getElementById('htw-list');
      const iconMap = { done: '✓', failed: '✕', active: '•', pending: '○' };
      list.innerHTML = steps.map((step, i) => {
        const icon = iconMap[step.state] || '○';
        const statusHtml = step.status !== undefined
          ? '<span class="' + (step.status >= 400 ? 'htw-status-err' : 'htw-status-ok') + '">' + esc(step.status) + '</span>'
          : '';
        const reqHtml = step.request
          ? '<div class="htw-req"><span class="badge badge-opt">' + esc(step.request.method) + '</span><span>' + esc(step.request.url) + '</span>' + statusHtml + '</div>'
          : '';
        const tokenBtn = step.decodedToken
          ? '<button type="button" data-token-id="' + esc(step.id) + '">' + (expandedTokenId === step.id ? 'Hide the token' : 'Show the token') + '</button>'
          : '';
        const docsLink = step.docsHref
          ? '<a href="' + esc(step.docsHref) + '" target="_blank" rel="noreferrer">Docs</a>'
          : '';
        const tokenPre = expandedTokenId === step.id && step.decodedToken
          ? '<pre>' + esc(JSON.stringify(step.decodedToken, null, 2)) + '</pre>'
          : '';
        return '<li class="htw-step ' + esc(step.state) + '">' +
          '<div class="htw-top">' +
            '<span class="htw-dot ' + esc(step.state) + '">' + icon + '</span>' +
            '<div style="flex:1;min-width:0;">' +
              '<div><strong>' + (i + 1) + '.</strong> ' + esc(step.title) + '</div>' +
              reqHtml +
              (step.note ? '<div class="muted" style="margin-top:4px;">' + esc(step.note) + '</div>' : '') +
              (step.error ? '<div style="color:var(--err);margin-top:4px;">' + esc(step.error) + '</div>' : '') +
              ((tokenBtn || docsLink) ? '<div class="htw-links" style="margin-top:6px;">' + tokenBtn + docsLink + '</div>' : '') +
              tokenPre +
            '</div>' +
          '</div>' +
        '</li>';
      }).join('');

      list.querySelectorAll('button[data-token-id]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.getAttribute('data-token-id');
          expandedTokenId = expandedTokenId === id ? null : id;
          renderHowThisWorks();
        });
      });
    }

    function renderWebhooks(deliveries) {
      const box = document.getElementById('webhook-body');
      if (!deliveries || deliveries.length === 0) {
        box.innerHTML = '<p class="muted">No deliveries received yet. Expected events: <code>user.created</code>, <code>organization.member.added</code>. ' +
          (INITIAL.hasWebhookSecret ? 'Click <strong>Send local signed test</strong> above to test signature verification.' : 'Add <code>LUMOAUTH_WEBHOOK_SECRET</code> to .env first.') + '</p>';
        return;
      }
      box.innerHTML = '<table><thead><tr><th>Time</th><th>Event</th><th>Delivery ID</th><th>Target</th><th>Status</th></tr></thead><tbody>' +
        deliveries.map((d) =>
          '<tr><td>' + esc(d.receivedAt) + '</td><td><code>' + esc(d.event) + '</code></td><td><code>' + esc(d.deliveryId) + '</code></td><td>' + esc(d.target || '—') + '</td><td><span class="badge badge-ok">' + (d.duplicate ? 'duplicate (200)' : 'verified (200)') + '</span></td></tr>'
        ).join('') +
        '</tbody></table>';
    }

    async function loadAudit() {
      const box = document.getElementById('audit-body');
      const status = document.getElementById('audit-status').value;
      const qs = new URLSearchParams({ eventType: 'mcp.management.tool_call', limit: '15' });
      if (status) qs.set('status', status);
      box.innerHTML = '<p class="muted">Querying GET /audit…</p>';
      try {
        const res = await fetch('/audit?' + qs.toString());
        const data = await res.json();
        if (data.trace) {
          steps = steps.filter((s) => !s.id.startsWith('audit')).concat([data.trace]);
          renderHowThisWorks();
        }
        if (!data.configured) {
          box.innerHTML = '<div class="banner banner-warn">Set a read-only <code>LUMOAUTH_API_KEY</code> (with <code>admin:audit:read</code>) from <a href="' + esc(data.portalKeysUrl) + '" target="_blank" rel="noreferrer">API keys</a> to query <code>mcp.management.tool_call</code> here, or view them directly in <a href="' + esc(data.portalAuditUrl) + '" target="_blank" rel="noreferrer">Audit logs</a>.</div>';
          return;
        }
        if (data.error) {
          box.innerHTML = '<div class="banner banner-warn">Audit query returned an error: ' + esc(data.error) + '</div>';
          return;
        }
        if (!data.entries || data.entries.length === 0) {
          box.innerHTML = '<p class="muted">No <code>mcp.management.tool_call</code> entries found for this filter yet. Run the checklist through your coding agent, then refresh.</p>';
          return;
        }
        box.innerHTML = '<p class="muted" style="margin-top:0;">Showing ' + data.entries.length + ' of ' + data.total + ' MCP tool call entries.</p>' +
          '<table><thead><tr><th>Time</th><th>Tool</th><th>Actor</th><th>Outcome</th><th>Connection / Details</th></tr></thead><tbody>' +
          data.entries.map((e) => {
            const ok = e.status === 'success';
            const detail = [
              e.application ? 'app: ' + e.application : null,
              e.clientId ? 'client: ' + e.clientId : null,
              e.statusReason ? 'reason: ' + e.statusReason : null,
              e.fields && e.fields.length ? 'fields: ' + e.fields.join(', ') : null,
            ].filter(Boolean).join(' · ');
            return '<tr>' +
              '<td>' + esc(e.createdAt) + '</td>' +
              '<td><code>' + esc(e.targetName || e.eventType) + '</code></td>' +
              '<td>' + esc(e.actorName || e.actorId || '—') + '</td>' +
              '<td><span class="badge ' + (ok ? 'badge-ok' : 'badge-miss') + '">' + esc(e.status) + '</span></td>' +
              '<td class="muted">' + esc(detail || e.message || '—') + '</td>' +
            '</tr>';
          }).join('') +
          '</tbody></table>';
      } catch (err) {
        box.innerHTML = '<div class="banner banner-warn">Could not reach /audit: ' + esc(err.message) + '</div>';
      }
    }

    async function runLiveVerify() {
      const box = document.getElementById('live-check-results');
      box.innerHTML = '<p class="muted">Running live checks against LumoAuth…</p>';
      try {
        const res = await fetch('/api/verify?live=1');
        const data = await res.json();
        if (Array.isArray(data.steps) && data.steps.length) {
          steps = data.steps;
          renderHowThisWorks();
        }
        const rows = [
          ['MCP Discovery (RFC 9728)', data.checks.mcpDiscovery],
          ['Organization OIDC Discovery', data.checks.oidcDiscovery],
          ['Application', data.checks.application],
          ['3 Customer Roles', data.checks.roles],
          ['Webhook', data.checks.webhook],
        ].filter(([, v]) => v !== null);
        box.innerHTML = rows.length
          ? '<table><thead><tr><th>Live check</th><th>Result</th></tr></thead><tbody>' +
            rows.map(([label, v]) =>
              '<tr><td>' + esc(label) + '</td><td><span class="badge ' + (v.ok ? 'badge-ok' : 'badge-miss') + '">' + (v.ok ? 'pass' : 'fail') + '</span> <span class="muted">' + esc(JSON.stringify(v)) + '</span></td></tr>'
            ).join('') +
            '</tbody></table>'
          : '<p class="muted">Set LUMOAUTH_ORG_ID (and optional LUMOAUTH_API_KEY) to verify live resources.</p>';
      } catch (err) {
        box.innerHTML = '<div class="banner banner-warn">Live verification failed: ' + esc(err.message) + '</div>';
      }
    }

    async function sendLocalWebhookTest() {
      const res = await fetch('/api/webhooks/test-local', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ event: 'user.created' }),
      });
      const data = await res.json();
      if (data.ok) {
        const listRes = await fetch('/api/webhooks');
        const listData = await listRes.json();
        renderWebhooks(listData.deliveries);
        const verifyRes = await fetch('/api/verify');
        const verifyData = await verifyRes.json();
        if (Array.isArray(verifyData.steps)) {
          steps = verifyData.steps;
          renderHowThisWorks();
        }
      }
    }

    function setPanelVisible(visible) {
      const panel = document.getElementById('htw-panel');
      const layout = document.getElementById('main-layout');
      const toggleBtn = document.getElementById('btn-toggle-htw');
      panel.style.display = visible ? '' : 'none';
      layout.classList.toggle('panel-closed', !visible);
      toggleBtn.textContent = visible ? 'Hide panel' : 'How this works';
    }

    document.getElementById('btn-verify').addEventListener('click', runLiveVerify);
    document.getElementById('btn-audit').addEventListener('click', loadAudit);
    document.getElementById('audit-status').addEventListener('change', loadAudit);
    document.getElementById('btn-webhook-test').addEventListener('click', sendLocalWebhookTest);
    document.getElementById('btn-close-htw').addEventListener('click', () => setPanelVisible(false));
    document.getElementById('btn-toggle-htw').addEventListener('click', () => {
      const open = document.getElementById('htw-panel').style.display !== 'none';
      setPanelVisible(!open);
    });

    renderEnvTable();
    renderWebhooks(INITIAL.deliveries);
    renderHowThisWorks();
    loadAudit();
  </script>
</body>
</html>`);
  });

  // Clean JSON error handler for Express 5.
  app.use((err, _req, res, _next) => {
    const status = err?.statusCode || err?.status || 500;
    res.status(status).json({
      error: err?.code || 'server_error',
      message: err?.message || 'Unexpected error.',
    });
  });

  return { app, config };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const { app, config } = createApp();
  const server = app.listen(config.port, process.env.HOST || '127.0.0.1', () => {
    console.log(`Runbook sample app listening on ${config.appUrl} (org: ${config.orgId || 'not set'})`);
    if (!config.fullyConfigured) {
      console.log(`Missing .env settings: ${config.missingRequired.map((m) => m.name).join(', ')}`);
      console.log(`Open ${config.appUrl} for the first-run configuration check and portal links.`);
    }
  });
  process.on('SIGTERM', () => server.close(() => process.exit(0)));
  process.on('SIGINT', () => server.close(() => process.exit(0)));
}
