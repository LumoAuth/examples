// Watchfloor SOC Dashboard & Security Event Receiver (Express 5 + @lumoauth/express + @lumoauth/backend).
//
// Endpoints:
//   GET  /                                  SOC operations console (missing-config guard + How this works)
//   GET  /auth/login|callback|logout        Operator sign-in via @lumoauth/express lumoAuthMiddleware()
//   GET  /api/me                            Protected operator profile via requireAuth()
//   GET  /api/health                        Health check for Docker Compose and E2E verification
//   GET  /api/config                        First-run environment check with LumoAuth portal links
//   GET  /api/events                        Live feed of webhooks, CAEP SETs, SIEM logs, and How this works steps
//   POST /webhooks/lumoauth                 HMAC-SHA256 verified webhook receiver (rotation + dedup + tunnel mode)
//   POST /ssf/receive                       Outbound OpenID SSF / CAEP 1.0 SET receiver (JWKS + typ + jti dedup)
//   GET  /ssf/jwks.json                     Public ES256 JWKS for LumoAuth's Inbound SSF receiver
//   POST /siem/ocsf                         Generic HTTP (OCSF 1.3) log sink endpoint + OTel Collector bridge
//   POST /api/send-signal                   Signs and pushes an inbound CAEP `session-revoked` SET to LumoAuth
//   POST /api/agents/:agentId/kill-switch   Suspends or reactivates the monitored agent via LumoAuth Admin API
//   POST /api/device-posture/check          Evaluates the device-posture ABAC policy via @lumoauth/backend
//   GET  /api/audit-logs                    Queries recent LumoAuth audit logs with HTTP 429 retry
//   POST /api/self-test                     Runs a local cryptographic self-test across webhook, SET, and OCSF paths
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import session from 'express-session';
import { lumoAuthMiddleware, requireAuth } from '@lumoauth/express';
import { LumoAuthBackend, LumoAuthRateLimitError } from '@lumoauth/backend';
import { createLocalJWKSet, createRemoteJWKSet, jwtVerify } from 'jose';
import { CAEP_EVENTS, createTransmitterKeyStore } from './ssf.mjs';
import {
  decodeJwtParts,
  normalizeOcsfPayload,
  ocsfToOtlpPayload,
  signWebhookPayload,
  verifyBearerToken,
  verifyOutboundSet,
  verifyWebhookSignature,
} from './verify.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RECEIVER_ROOT = path.resolve(__dirname, '..');
const APP_ROOT = path.resolve(RECEIVER_ROOT, '..');
const FALLBACK_SESSION_SECRET = randomBytes(32).toString('hex');

const DOCS = {
  threatDetection: 'https://docs.lumoauth.dev/user-guide/security/threat-detection',
  siem: 'https://docs.lumoauth.dev/integrations/siem-log-export',
  alerting: 'https://docs.lumoauth.dev/integrations/alerting',
  sharedSignals: 'https://docs.lumoauth.dev/agents/shared-signals',
  sharedSignalsInbound: 'https://docs.lumoauth.dev/agents/shared-signals#receiving-signals',
  webhooks: 'https://docs.lumoauth.dev/user-guide/integrations/webhooks',
  killSwitch: 'https://docs.lumoauth.dev/agents/governance',
  devicePosture: 'https://docs.lumoauth.dev/integrations/device-posture',
  auditLogs: 'https://docs.lumoauth.dev/user-guide/compliance/audit-logs',
  rateLimiting: 'https://docs.lumoauth.dev/user-guide/security/rate-limiting',
  tunnel: 'https://docs.lumoauth.dev/cli/tunnel',
};

const PLACEHOLDERS = new Set([
  '',
  'REPLACE_ME',
  'your-org-slug',
  'sandbox-your-org',
  'lmk_REPLACE_ME',
  'whsec_REPLACE_ME',
  'ssfb_REPLACE_ME',
  'ssfr_REPLACE_ME',
]);

function isConfigured(value) {
  return typeof value === 'string' && value.trim() !== '' && !PLACEHOLDERS.has(value.trim());
}

/** Loads KEY=VALUE pairs from receiver/.env and ../.env without overwriting shell variables. */
export function loadDotEnv(candidates = [path.join(RECEIVER_ROOT, '.env'), path.join(APP_ROOT, '.env')]) {
  for (const envPath of candidates) {
    if (!fs.existsSync(envPath)) continue;
    for (const rawLine of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const stripped = line.startsWith('export ') ? line.slice(7).trim() : line;
      const eq = stripped.indexOf('=');
      if (eq <= 0) continue;
      const key = stripped.slice(0, eq).trim();
      let value = stripped.slice(eq + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      if (process.env[key] === undefined || process.env[key] === '') {
        process.env[key] = value;
      }
    }
  }
}

export function readConfig(env = process.env) {
  const port = Number(env.PORT || 3000);
  const baseUrl = (env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
  const orgId = (env.LUMOAUTH_ORG_ID || '').trim();
  const apiKey = (env.LUMOAUTH_API_KEY || '').trim();
  const clientId = (env.LUMOAUTH_CLIENT_ID || '').trim();
  const clientSecret = (env.LUMOAUTH_CLIENT_SECRET || '').trim();
  const agentId = (env.WATCHFLOOR_AGENT_ID || '').trim();
  const receiverUrl = (env.RECEIVER_URL || `http://localhost:${port}`).replace(/\/+$/, '');
  const publicReceiverUrl = (env.RECEIVER_PUBLIC_URL || '').trim().replace(/\/+$/, '');
  const webhookSecret = (env.LUMOAUTH_WEBHOOK_SECRET || '').trim();
  const allowUnsignedTunnel = env.ALLOW_UNSIGNED_TUNNEL === '1';
  const ssfAudience = (env.SSF_AUDIENCE || publicReceiverUrl || 'https://watchfloor.northwind-labs.example').trim();
  const ssfBearerToken = (env.SSF_BEARER_TOKEN || '').trim();
  const ssfInboundStreamId = (env.SSF_INBOUND_STREAM_ID || '').trim();
  const ssfInboundBearer = (env.SSF_INBOUND_BEARER || '').trim();
  const ssfInboundIssuer = (env.SSF_INBOUND_ISSUER || publicReceiverUrl || 'https://watchfloor.northwind-labs.example').replace(/\/+$/, '');
  const ssfInboundAudience = (
    env.SSF_INBOUND_AUDIENCE || `${baseUrl}/orgs/${isConfigured(orgId) ? encodeURIComponent(orgId) : '<org>'}`
  ).replace(/\/+$/, '');
  const ssfKeyPath = env.SSF_SIGNING_PRIVATE_KEY_PATH || path.join(RECEIVER_ROOT, '.keys', 'ssf-transmitter.pem');
  const siemBearer = (env.SIEM_OCSF_BEARER_TOKEN || '').trim();
  const collectorUrl = (env.COLLECTOR_URL || 'http://localhost:4318').replace(/\/+$/, '');
  const collectorExportFile = env.COLLECTOR_EXPORT_FILE || path.join(APP_ROOT, 'collector', 'data', 'siem-events.jsonl');
  const domain = (env.SPRAY_TARGET_DOMAIN || 'northwind-labs.example').trim();
  const rawSessionSecret = (env.SESSION_SECRET || '').trim();
  const hasRealSessionSecret = Boolean(rawSessionSecret && !rawSessionSecret.startsWith('replace-with-'));

  const orgSlugForLink = isConfigured(orgId) ? encodeURIComponent(orgId) : '<org>';
  const portalBase = `${baseUrl}/orgs/${orgSlugForLink}/portal`;
  const issuer = isConfigured(orgId) ? `${baseUrl}/orgs/${encodeURIComponent(orgId)}/api/v1` : null;

  const envChecks = [
    {
      name: 'LUMOAUTH_ORG_ID',
      required: true,
      present: isConfigured(orgId),
      preview: isConfigured(orgId) ? orgId : null,
      portalLabel: 'Organization onboarding',
      portalUrl: `${portalBase}/onboarding`,
      hint: 'Use a sandbox organization (prefix "sandbox-") for safe password-spray drills.',
    },
    {
      name: 'LUMOAUTH_API_KEY',
      required: true,
      present: isConfigured(apiKey),
      preview: isConfigured(apiKey) ? `${apiKey.slice(0, 8)}… (hidden)` : null,
      portalLabel: 'API keys',
      portalUrl: `${portalBase}/settings/api-keys`,
      hint: 'Needed for `npm run seed`, agent kill switch, and Audit Log queries.',
    },
    {
      name: 'LUMOAUTH_WEBHOOK_SECRET',
      required: !allowUnsignedTunnel,
      present: isConfigured(webhookSecret),
      preview: isConfigured(webhookSecret)
        ? `set (${webhookSecret.length} chars, hidden)`
        : allowUnsignedTunnel
          ? 'optional while ALLOW_UNSIGNED_TUNNEL=1 (lumo tunnel)'
          : null,
      portalLabel: 'Webhooks',
      portalUrl: `${portalBase}/integrations/webhooks`,
      hint: 'HMAC-SHA256 signing secret for POST /webhooks/lumoauth. Use ALLOW_UNSIGNED_TUNNEL=1 only with `lumo tunnel`.',
    },
    {
      name: 'WATCHFLOOR_AGENT_ID',
      required: false,
      present: isConfigured(agentId),
      preview: isConfigured(agentId) ? agentId : null,
      portalLabel: 'Agents',
      portalUrl: `${portalBase}/agents`,
      hint: 'Created by `npm run seed`. Used by the kill switch to trigger outbound CAEP session-revoked.',
    },
    {
      name: 'SSF_BEARER_TOKEN',
      required: false,
      present: isConfigured(ssfBearerToken),
      preview: isConfigured(ssfBearerToken) ? `set (${ssfBearerToken.length} chars, hidden)` : null,
      portalLabel: 'Security signals (outbound)',
      portalUrl: `${portalBase}/agent-guard/security-signals`,
      hint: 'Shared bearer checked on POST /ssf/receive for outbound CAEP SETs from LumoAuth.',
    },
    {
      name: 'SSF_INBOUND_STREAM_ID & SSF_INBOUND_BEARER',
      required: false,
      present: isConfigured(ssfInboundStreamId) && isConfigured(ssfInboundBearer),
      preview: isConfigured(ssfInboundStreamId) ? `${ssfInboundStreamId} (bearer hidden)` : null,
      portalLabel: 'Security signals (inbound)',
      portalUrl: `${portalBase}/agent-guard/security-signals?tab=receivers`,
      hint: 'Push stream ID (ssfr_...) and one-time bearer (ssfb_...) for sending inbound CAEP signals to LumoAuth.',
    },
    {
      name: 'LUMOAUTH_CLIENT_ID',
      required: false,
      present: isConfigured(clientId),
      preview: isConfigured(clientId) ? clientId : null,
      portalLabel: 'Applications',
      portalUrl: `${portalBase}/applications`,
      hint: 'Optional OAuth application created by `npm run seed` for @lumoauth/express operator sign-in and ABAC device posture checks.',
    },
  ];

  const portalChecklist = [
    {
      title: 'SIEM & log export (OTLP/HTTP or OCSF 1.3)',
      portalUrl: `${portalBase}/integrations/log-sinks`,
      note: 'Point OpenTelemetry sink at collector port 4318 or Generic HTTP (OCSF) sink at /siem/ocsf.',
      docsHref: DOCS.siem,
    },
    {
      title: 'Security alert channels (Slack, Teams, PagerDuty, Email)',
      portalUrl: `${portalBase}/integrations/alert-channels`,
      note: 'Routes high and critical threat alerts to your SOC channel.',
      docsHref: DOCS.alerting,
    },
    {
      title: 'Threat detection rules & automated responses',
      portalUrl: `${portalBase}/security/threat-detection`,
      note: 'Set Password spraying to 5 accounts in 10 minutes and enable "Block the sources".',
      docsHref: DOCS.threatDetection,
    },
    {
      title: 'Inbound SSF / CAEP receiver',
      portalUrl: `${portalBase}/agent-guard/security-signals?tab=receivers`,
      note: `Configure a Generic transmitter with JWKS URL ${publicReceiverUrl || 'https://<your-public-host>'}/ssf/jwks.json.`,
      docsHref: DOCS.sharedSignalsInbound,
    },
  ];

  return {
    port,
    baseUrl,
    orgId,
    apiKey,
    clientId,
    clientSecret,
    agentId,
    receiverUrl,
    publicReceiverUrl,
    webhookSecret,
    allowUnsignedTunnel,
    ssfAudience,
    ssfBearerToken,
    ssfInboundStreamId,
    ssfInboundBearer,
    ssfInboundIssuer,
    ssfInboundAudience,
    ssfKeyPath,
    siemBearer,
    collectorUrl,
    collectorExportFile,
    domain,
    portalBase,
    issuer,
    sessionSecret: hasRealSessionSecret ? rawSessionSecret : FALLBACK_SESSION_SECRET,
    authReady: isConfigured(orgId) && isConfigured(clientId),
    envChecks,
    missingRequired: envChecks.filter((item) => item.required && !item.present),
    portalChecklist,
  };
}

/** Reads the tail of the OpenTelemetry Collector JSONL export file when present. */
function readCollectorFileEvents(filePath, limit = 20) {
  const resolved = path.isAbsolute(filePath) ? filePath : path.resolve(APP_ROOT, filePath);
  if (!fs.existsSync(resolved)) return [];
  try {
    const raw = fs.readFileSync(resolved, 'utf8').trim();
    if (!raw) return [];
    const lines = raw.split(/\r?\n/).slice(-limit).reverse();
    const out = [];
    for (const line of lines) {
      try {
        const doc = JSON.parse(line);
        const records = (doc.resourceLogs || [])
          .flatMap((rl) => rl.scopeLogs || [])
          .flatMap((sl) => sl.logRecords || []);
        for (const rec of records) {
          const attrMap = Object.fromEntries(
            (rec.attributes || []).map((a) => [
              a.key,
              a.value?.stringValue ?? a.value?.intValue ?? a.value?.boolValue ?? '',
            ]),
          );
          out.push({
            id: attrMap['lumoauth.request_id'] || attrMap['ocsf.metadata.uid'] || `otel_${out.length + 1}`,
            source: 'otel-collector-file',
            time: rec.timeUnixNano
              ? new Date(Number(BigInt(rec.timeUnixNano) / 1_000_000n)).toISOString()
              : new Date().toISOString(),
            className: attrMap['ocsf.class_name'] || 'OTLP LogRecord',
            eventType: attrMap['event.name'] || 'audit.event',
            severity: String(rec.severityText || 'INFO').toLowerCase(),
            status: attrMap['event.outcome'] || 'recorded',
            message: rec.body?.stringValue || 'OTLP audit log record',
            actor: attrMap['enduser.name'] || attrMap['enduser.id'] || null,
            sourceIp: attrMap['client.address'] || null,
          });
        }
      } catch {
        // Ignore partial line while collector flushes.
      }
    }
    return out.slice(0, limit);
  } catch {
    return [];
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Calls the LumoAuth Admin API with HTTP 429 Retry-After handling. */
async function adminApiCall(config, method, apiPath, body, fetchImpl = globalThis.fetch) {
  if (!isConfigured(config.orgId) || !isConfigured(config.apiKey)) {
    const err = new Error('LUMOAUTH_ORG_ID and LUMOAUTH_API_KEY must be set in .env.');
    err.status = 503;
    throw err;
  }
  const fullUrl = `${config.baseUrl}/orgs/${encodeURIComponent(config.orgId)}/api/v1${apiPath}`;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const response = await fetchImpl(fullUrl, {
      method,
      headers: {
        'X-API-Key': config.apiKey,
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (response.status === 429 && attempt < 3) {
      const waitSec = Number(response.headers.get('retry-after')) || attempt;
      await sleep(waitSec * 1000);
      continue;
    }
    const text = await response.text();
    let parsed = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = text ? { raw: text } : null;
    }
    if (!response.ok) {
      const err = new Error(parsed?.error || parsed?.message || `HTTP ${response.status}`);
      err.status = response.status;
      err.url = fullUrl;
      err.body = parsed;
      throw err;
    }
    return { status: response.status, url: fullUrl, data: parsed };
  }
  const err = new Error('Admin API rate limit retry exhausted');
  err.status = 429;
  err.url = fullUrl;
  throw err;
}

export function createApp(env = process.env, { fetchImpl = globalThis.fetch } = {}) {
  const config = readConfig(env);
  const transmitter = createTransmitterKeyStore(config.ssfKeyPath);
  const remoteJwks = config.issuer ? createRemoteJWKSet(new URL(`${config.issuer}/.well-known/jwks.json`)) : null;

  const app = express();

  // In-memory SOC state for the Watchfloor dashboard.
  const seenDeliveries = new Set();
  const seenSetJtis = new Set();
  const webhookEvents = [];
  const outboundSets = [];
  const inboundSets = [];
  const ocsfEvents = [];
  const flowSteps = [];

  // Simulated local service sessions that drop immediately when CAEP `session-revoked` arrives.
  const activeSessions = new Map([
    [
      `maya.chen@${config.domain}`,
      {
        subject: `maya.chen@${config.domain}`,
        kind: 'user',
        label: 'Maya Chen (SOC Analyst)',
        status: 'active',
        updatedAt: new Date().toISOString(),
      },
    ],
  ]);
  if (isConfigured(config.agentId)) {
    const agentSub = config.agentId.startsWith('agent_') ? config.agentId : `agent_${config.agentId}`;
    activeSessions.set(agentSub, {
      subject: agentSub,
      kind: 'agent',
      label: 'Watchfloor Triage Agent',
      status: 'active',
      updatedAt: new Date().toISOString(),
    });
  }

  let agentState = {
    agentId: isConfigured(config.agentId) ? config.agentId : null,
    name: 'Watchfloor Triage Agent',
    status: 'active',
    lastActionAt: null,
  };

  function recordStep(step) {
    flowSteps.unshift({
      id: `step_${Date.now()}_${randomBytes(3).toString('hex')}`,
      timestamp: new Date().toISOString(),
      ...step,
    });
    if (flowSteps.length > 30) flowSteps.pop();
  }

  recordStep({
    title: 'Watchfloor SOC receiver initialized',
    state: config.missingRequired.length === 0 ? 'done' : 'pending',
    request: { method: 'GET', url: '/api/config' },
    status: 200,
    note:
      config.missingRequired.length === 0
        ? `Ready for organization "${config.orgId}". Serving ES256 JWKS (kid=${transmitter.getKeyInfo().kid.slice(0, 12)}…) at GET /ssf/jwks.json.`
        : `Waiting for ${config.missingRequired.map((m) => m.name).join(', ')} in .env. Follow the setup checklist above.`,
    docsHref: DOCS.threatDetection,
  });

  // ── 1. Webhook endpoint (MUST mount before express.json() for raw HMAC bytes) ──
  app.post('/webhooks/lumoauth', express.raw({ type: 'application/json' }), (req, res) => {
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from(String(req.body ?? ''), 'utf8');
    const sigHeader = req.get('X-LumoAuth-Signature');
    const prevSigHeader = req.get('X-LumoAuth-Signature-Previous');
    const eventName = req.get('X-LumoAuth-Event') || 'unknown';

    let deliveryId = null;
    let verificationMode = 'hmac-sha256';

    if (sigHeader) {
      const verified =
        verifyWebhookSignature(sigHeader, rawBody, config.webhookSecret) ??
        verifyWebhookSignature(prevSigHeader, rawBody, config.webhookSecret);
      if (!verified) {
        recordStep({
          title: `Rejected webhook (${eventName}) — invalid signature`,
          state: 'failed',
          request: { method: 'POST', url: '/webhooks/lumoauth' },
          status: 401,
          error: 'X-LumoAuth-Signature failed HMAC-SHA256 verification or timestamp exceeded 300 seconds.',
          docsHref: DOCS.webhooks,
        });
        return res.status(401).json({ error: 'invalid_signature' });
      }
      deliveryId = verified.deliveryId;
    } else if (config.allowUnsignedTunnel) {
      deliveryId = req.get('X-LumoAuth-Delivery') || `tunnel_${Date.now()}_${randomBytes(4).toString('hex')}`;
      verificationMode = 'lumo-tunnel-unsigned';
    } else {
      recordStep({
        title: `Rejected unsigned webhook (${eventName})`,
        state: 'failed',
        request: { method: 'POST', url: '/webhooks/lumoauth' },
        status: 401,
        error: 'Missing X-LumoAuth-Signature header and ALLOW_UNSIGNED_TUNNEL is not enabled.',
        docsHref: DOCS.webhooks,
      });
      return res.status(401).json({ error: 'missing_signature' });
    }

    const duplicate = seenDeliveries.has(deliveryId);
    seenDeliveries.add(deliveryId);

    // Respond 200 immediately: LumoAuth times out webhook deliveries after 5 seconds.
    res.json({ received: true, deliveryId, duplicate, event: eventName });

    if (duplicate) {
      recordStep({
        title: `Ignored duplicate webhook (${eventName})`,
        state: 'done',
        request: { method: 'POST', url: '/webhooks/lumoauth' },
        status: 200,
        note: `Delivery ${deliveryId} was already handled; returned 200 so LumoAuth stops retrying.`,
        docsHref: DOCS.webhooks,
      });
      return;
    }

    let body = {};
    try {
      body = JSON.parse(rawBody.toString('utf8'));
    } catch {
      body = {};
    }
    const data = body.data ?? body;
    const metadata = data.metadata ?? {};

    const entry = {
      deliveryId,
      event: eventName,
      verificationMode,
      receivedAt: new Date().toISOString(),
      targetId: data.target_id ?? data.agent_id ?? data.user_id ?? null,
      targetName: data.target_name ?? data.email ?? null,
      severity: metadata.severity ?? (eventName === 'agent.revoked' ? 'high' : 'info'),
      incidentType: metadata.incident_type ?? null,
      resolution: metadata.resolution ?? null,
      agentStatus: metadata.status ?? null,
      metadata,
    };
    webhookEvents.unshift(entry);
    if (webhookEvents.length > 40) webhookEvents.pop();

    // React to agent suspension/revocation webhooks immediately.
    if (eventName === 'agent.revoked' || (eventName === 'agent.updated' && metadata.status && metadata.status !== 'active')) {
      const sub = entry.targetId
        ? (String(entry.targetId).startsWith('agent_') ? String(entry.targetId) : `agent_${entry.targetId}`)
        : null;
      if (sub && activeSessions.has(sub)) {
        activeSessions.set(sub, {
          ...activeSessions.get(sub),
          status: `revoked (${metadata.status || 'revoked'})`,
          updatedAt: new Date().toISOString(),
        });
      }
      if (entry.targetId && entry.targetId === agentState.agentId) {
        agentState = { ...agentState, status: metadata.status || 'revoked', lastActionAt: new Date().toISOString() };
      }
    }

    recordStep({
      title: `Accepted webhook: ${eventName}`,
      state: 'done',
      request: { method: 'POST', url: '/webhooks/lumoauth' },
      status: 200,
      note:
        eventName === 'threat.incident.opened'
          ? `Incident ${entry.targetId || ''} (${entry.incidentType || 'threat'}, severity ${entry.severity}) verified via ${verificationMode}.`
          : `Delivery ${deliveryId} verified via ${verificationMode}.`,
      docsHref: eventName.startsWith('threat.') ? DOCS.threatDetection : DOCS.webhooks,
    });
  });

  // ── 2. Outbound SSF / CAEP 1.0 SET push receiver (RFC 8935) ─────────────────
  app.post('/ssf/receive', express.text({ type: 'application/secevent+jwt', limit: '64kb' }), async (req, res) => {
    if (isConfigured(config.ssfBearerToken)) {
      if (!verifyBearerToken(req.get('Authorization'), config.ssfBearerToken)) {
        recordStep({
          title: 'Rejected outbound SSF delivery — invalid bearer token',
          state: 'failed',
          request: { method: 'POST', url: '/ssf/receive' },
          status: 401,
          error: 'Authorization header did not match SSF_BEARER_TOKEN.',
          docsHref: DOCS.sharedSignals,
        });
        return res.status(401).json({ err: 'authentication_failed', description: 'Invalid or missing bearer token' });
      }
    }

    const rawSet = typeof req.body === 'string' ? req.body.trim() : '';
    if (!rawSet) {
      return res.status(400).json({ err: 'invalid_request', description: 'Empty SET body' });
    }

    if (!remoteJwks || !config.issuer) {
      return res.status(503).json({
        err: 'invalid_request',
        description: 'Set LUMOAUTH_ORG_ID so the receiver knows the transmitter issuer and JWKS URL.',
      });
    }

    let verified;
    try {
      verified = await verifyOutboundSet(rawSet, {
        jwks: remoteJwks,
        issuer: config.issuer,
        audience: config.ssfAudience,
      });
    } catch (error) {
      recordStep({
        title: 'Rejected outbound CAEP SET — verification failed',
        state: 'failed',
        request: { method: 'POST', url: '/ssf/receive' },
        status: 400,
        error: error instanceof Error ? error.message : String(error),
        decodedToken: decodeJwtParts(rawSet),
        docsHref: DOCS.sharedSignals,
      });
      return res.status(400).json({
        err: 'invalid_request',
        description: error instanceof Error ? error.message : String(error),
      });
    }

    const { header, payload } = verified;
    const jti = String(payload.jti || '');
    const duplicate = Boolean(jti && seenSetJtis.has(jti));
    if (jti) seenSetJtis.add(jti);

    const eventsObj = payload.events && typeof payload.events === 'object' ? payload.events : {};
    const eventTypes = Object.keys(eventsObj);
    const subId = payload.sub_id || {};
    const subjectKey = subId.sub || subId.email || subId.id || 'unknown';

    if (!duplicate) {
      for (const [eventType, details] of Object.entries(eventsObj)) {
        if (eventType === CAEP_EVENTS.SESSION_REVOKED) {
          const prev = activeSessions.get(subjectKey);
          activeSessions.set(subjectKey, {
            subject: subjectKey,
            kind: subjectKey.startsWith('agent_') ? 'agent' : 'user',
            label: prev?.label || subjectKey,
            status: 'revoked by CAEP',
            reason: details?.reason_admin?.en || 'session-revoked',
            updatedAt: new Date().toISOString(),
          });
        }
      }

      outboundSets.unshift({
        jti,
        receivedAt: new Date().toISOString(),
        eventTypes,
        subject: subjectKey,
        subId,
        header,
        payload,
      });
      if (outboundSets.length > 30) outboundSets.pop();
    }

    recordStep({
      title: duplicate
        ? `Ignored duplicate outbound SET (${eventTypes[0] || 'event'})`
        : `Verified outbound CAEP SET (${eventTypes.map((e) => e.split('/').pop()).join(', ')})`,
      state: 'done',
      request: { method: 'POST', url: '/ssf/receive' },
      status: 202,
      note: `Verified RS256/ES256 signature against ${config.issuer}/.well-known/jwks.json (typ=secevent+jwt, subject=${subjectKey}).`,
      decodedToken: { header, payload },
      docsHref: DOCS.sharedSignals,
    });

    // RFC 8935: answer 202 Accepted once stored; any other status triggers retries.
    return res.status(202).end();
  });

  app.use(express.json({ limit: '512kb' }));
  app.use(
    session({
      secret: config.sessionSecret,
      resave: false,
      saveUninitialized: false,
      cookie: {
        httpOnly: true,
        sameSite: 'lax',
        secure: env.NODE_ENV === 'production' || config.receiverUrl.startsWith('https:'),
      },
    }),
  );

  // Mount @lumoauth/express sign-in routes when an OAuth client is configured.
  if (config.authReady) {
    app.use(
      lumoAuthMiddleware({
        baseUrl: config.baseUrl,
        organization: config.orgId,
        clientId: config.clientId,
        clientSecret: config.clientSecret || undefined,
        scope: 'openid profile email abac:read',
        postLogoutRedirect: `${config.receiverUrl}/`,
      }),
    );
  } else {
    app.get('/auth/login', (_req, res) => res.redirect('/?setup=missing-client'));
    app.get('/auth/logout', (_req, res) => res.redirect('/'));
  }

  // ── 3. Public ES256 JWKS for LumoAuth's Inbound SSF Receiver ────────────────
  app.get('/ssf/jwks.json', (_req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json(transmitter.getPublicJwks());
  });

  // ── 4. Generic HTTP (OCSF 1.3) SIEM log sink receiver ───────────────────────
  app.post('/siem/ocsf', async (req, res) => {
    if (isConfigured(config.siemBearer) && !verifyBearerToken(req.get('Authorization'), config.siemBearer)) {
      return res.status(401).json({ error: 'unauthorized' });
    }
    const normalized = normalizeOcsfPayload(req.body);
    if (normalized.length === 0) {
      return res.status(400).json({ error: 'invalid_ocsf_payload' });
    }
    for (const item of normalized) {
      ocsfEvents.unshift(item);
      if (ocsfEvents.length > 50) ocsfEvents.pop();
    }

    // Best-effort bridge into the local OpenTelemetry Collector so both OCSF and OTLP appear together.
    let forwardedToCollector = false;
    try {
      for (const item of normalized) {
        const otlpResp = await fetchImpl(`${config.collectorUrl}/v1/logs`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(ocsfToOtlpPayload(item)),
        });
        if (otlpResp.ok) forwardedToCollector = true;
      }
    } catch {
      // Collector may not be started yet; the OCSF event is still recorded in Watchfloor.
    }

    recordStep({
      title: `Ingested ${normalized.length} OCSF 1.3 SIEM event(s)`,
      state: 'done',
      request: { method: 'POST', url: '/siem/ocsf' },
      status: 200,
      note: `${normalized[0].className} (${normalized[0].eventType}, ${normalized[0].status})${forwardedToCollector ? ' — forwarded to local OpenTelemetry Collector.' : '.'}`,
      docsHref: DOCS.siem,
    });

    return res.json({ accepted: normalized.length, forwardedToCollector });
  });

  // ── 5. Health, config, operator profile, and live SOC state ─────────────────
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'watchfloor-receiver',
      orgId: isConfigured(config.orgId) ? config.orgId : null,
      authReady: config.authReady,
      configured: config.missingRequired.length === 0,
      missingCount: config.missingRequired.length,
      jwksKid: transmitter.getKeyInfo().kid,
    });
  });

  app.get('/api/config', (req, res) => {
    const tokens = req.session?.__lumoAuth?.tokens;
    const decodedSessionToken = decodeJwtParts(tokens?.id_token) ?? decodeJwtParts(tokens?.access_token);
    res.json({
      orgId: isConfigured(config.orgId) ? config.orgId : null,
      baseUrl: config.baseUrl,
      portalBase: config.portalBase,
      receiverUrl: config.receiverUrl,
      publicReceiverUrl: config.publicReceiverUrl || null,
      allowUnsignedTunnel: config.allowUnsignedTunnel,
      authReady: config.authReady,
      fullyConfigured: config.missingRequired.length === 0,
      jwksUrl: `${config.publicReceiverUrl || config.receiverUrl}/ssf/jwks.json`,
      jwksKey: transmitter.getKeyInfo(),
      defaultTargetEmail: `maya.chen@${config.domain}`,
      agentId: isConfigured(config.agentId) ? config.agentId : null,
      inboundReady: isConfigured(config.orgId) && isConfigured(config.ssfInboundStreamId) && isConfigured(config.ssfInboundBearer),
      user: req.user ?? null,
      decodedSessionToken,
      envChecks: config.envChecks,
      portalChecklist: config.portalChecklist,
    });
  });

  if (config.authReady) {
    app.get('/api/me', requireAuth(), (req, res) => {
      const tokens = req.session?.__lumoAuth?.tokens;
      res.json({
        user: req.user,
        tokenType: req.lumoAuth?.tokenType ?? 'Bearer',
        decodedToken: decodeJwtParts(tokens?.id_token) ?? decodeJwtParts(tokens?.access_token),
      });
    });
  } else {
    app.get('/api/me', (_req, res) => {
      res.status(503).json({
        error: 'auth_not_configured',
        message: 'Run `npm run seed` and copy LUMOAUTH_CLIENT_ID and LUMOAUTH_CLIENT_SECRET into .env.',
      });
    });
  }

  app.get('/api/events', (_req, res) => {
    const collectorFileEvents = readCollectorFileEvents(config.collectorExportFile, 20);
    res.json({
      webhooks: webhookEvents,
      outboundSets,
      inboundSets,
      siemEvents: [...ocsfEvents.slice(0, 20), ...collectorFileEvents].slice(0, 30),
      activeSessions: Array.from(activeSessions.values()),
      agent: agentState,
      steps: flowSteps,
    });
  });

  // ── 6. Send inbound CAEP `session-revoked` SET to LumoAuth ──────────────────
  app.post('/api/send-signal', async (req, res) => {
    const subjectEmail = typeof req.body?.email === 'string' && req.body.email.trim()
      ? req.body.email.trim()
      : `maya.chen@${config.domain}`;
    const targetAgentId = typeof req.body?.agentId === 'string' ? req.body.agentId.trim() : '';
    const reason = typeof req.body?.reason === 'string' && req.body.reason.trim()
      ? req.body.reason.trim()
      : 'External identity provider reported a compromised session';
    const dryRun = req.body?.dryRun === true;

    const preview = transmitter.buildSessionRevokedSet({
      issuer: config.ssfInboundIssuer,
      audience: config.ssfInboundAudience,
      subjectEmail: targetAgentId ? undefined : subjectEmail,
      agentId: targetAgentId || undefined,
      reason,
    });

    if (dryRun) {
      const entry = {
        jti: preview.payload.jti,
        sentAt: new Date().toISOString(),
        mode: 'dry-run',
        status: 200,
        subject: targetAgentId ? `agent_${targetAgentId.replace(/^agent_/, '')}` : subjectEmail,
        decoded: { header: preview.header, payload: preview.payload },
      };
      inboundSets.unshift(entry);
      if (inboundSets.length > 20) inboundSets.pop();
      recordStep({
        title: `Previewed inbound CAEP session-revoked SET (${entry.subject})`,
        state: 'done',
        request: { method: 'POST', url: '/api/send-signal (dry-run)' },
        status: 200,
        note: 'Signed locally with ES256 (typ=secevent+jwt). Add SSF_INBOUND_STREAM_ID and SSF_INBOUND_BEARER to push it live to LumoAuth.',
        decodedToken: entry.decoded,
        docsHref: DOCS.sharedSignalsInbound,
      });
      return res.json({ ok: true, dryRun: true, ...entry });
    }

    if (!isConfigured(config.orgId) || !isConfigured(config.ssfInboundStreamId) || !isConfigured(config.ssfInboundBearer)) {
      const portalLink = `${config.portalBase}/agent-guard/security-signals?tab=receivers`;
      recordStep({
        title: 'Inbound CAEP push blocked — missing receiver settings',
        state: 'failed',
        request: { method: 'POST', url: '/api/send-signal' },
        status: 400,
        error: `Set SSF_INBOUND_STREAM_ID and SSF_INBOUND_BEARER from ${portalLink}.`,
        decodedToken: { header: preview.header, payload: preview.payload },
        docsHref: DOCS.sharedSignalsInbound,
      });
      return res.status(400).json({
        error: 'missing_inbound_stream_config',
        message: 'Create an inbound SSF receiver in the portal and copy SSF_INBOUND_STREAM_ID and SSF_INBOUND_BEARER into .env.',
        portalUrl: portalLink,
        decodedPreview: { header: preview.header, payload: preview.payload },
      });
    }

    try {
      const result = await transmitter.sendInboundSignal({
        baseUrl: config.baseUrl,
        orgId: config.orgId,
        streamId: config.ssfInboundStreamId,
        bearerToken: config.ssfInboundBearer,
        issuer: config.ssfInboundIssuer,
        audience: config.ssfInboundAudience,
        subjectEmail: targetAgentId ? undefined : subjectEmail,
        agentId: targetAgentId || undefined,
        reason,
        fetchImpl,
      });

      const subjectLabel = targetAgentId ? `agent_${targetAgentId.replace(/^agent_/, '')}` : subjectEmail;
      inboundSets.unshift({
        jti: result.decoded.payload.jti,
        sentAt: new Date().toISOString(),
        mode: 'live',
        status: result.status,
        ok: result.ok,
        subject: subjectLabel,
        decoded: result.decoded,
        responseBody: result.responseBody,
      });
      if (inboundSets.length > 20) inboundSets.pop();

      recordStep({
        title: result.ok
          ? `Pushed inbound CAEP session-revoked for ${subjectLabel}`
          : `Inbound CAEP push rejected (${result.status})`,
        state: result.ok ? 'done' : 'failed',
        request: { method: 'POST', url: result.endpoint },
        status: result.status,
        note: result.ok
          ? 'LumoAuth returned 202 Accepted, revoked matching user sessions/tokens, suspended owned agents, and re-emitted session-revoked outbound.'
          : undefined,
        error: result.ok ? undefined : (result.responseBody?.description || result.responseBody?.err || `HTTP ${result.status}`),
        decodedToken: result.decoded,
        docsHref: DOCS.sharedSignalsInbound,
      });

      return res.status(result.ok ? 202 : result.status).json(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      recordStep({
        title: 'Inbound CAEP push failed (network error)',
        state: 'failed',
        request: { method: 'POST', url: '/api/send-signal' },
        status: 502,
        error: message,
        docsHref: DOCS.sharedSignalsInbound,
      });
      return res.status(502).json({ error: 'network_error', message });
    }
  });

  // ── 7. Agent kill switch (suspend / reactivate) ─────────────────────────────
  app.post('/api/agents/:agentId/kill-switch', async (req, res) => {
    const targetId = String(req.params.agentId || config.agentId || '').trim();
    const action = req.body?.action === 'reactivate' ? 'reactivate' : 'suspend';
    if (!targetId) {
      return res.status(400).json({ error: 'missing_agent_id', message: 'Provide an agent ID or set WATCHFLOOR_AGENT_ID.' });
    }

    const endpointPath =
      action === 'reactivate'
        ? `/admin/agents/${encodeURIComponent(targetId)}/enable`
        : `/admin/agents/${encodeURIComponent(targetId)}/disable`;

    try {
      const answer = await adminApiCall(config, 'POST', endpointPath, undefined, fetchImpl);
      const nextStatus = action === 'reactivate' ? 'active' : 'suspended';
      agentState = {
        agentId: targetId,
        name: agentState.name,
        status: nextStatus,
        lastActionAt: new Date().toISOString(),
      };
      const agentSub = targetId.startsWith('agent_') ? targetId : `agent_${targetId}`;
      activeSessions.set(agentSub, {
        subject: agentSub,
        kind: 'agent',
        label: agentState.name,
        status: nextStatus,
        updatedAt: new Date().toISOString(),
      });

      recordStep({
        title: action === 'reactivate' ? `Reactivated agent ${targetId}` : `Suspended agent ${targetId} (kill switch)`,
        state: 'done',
        request: { method: 'POST', url: answer.url },
        status: answer.status,
        note:
          action === 'reactivate'
            ? 'Agent is active again. Previously revoked tokens stay invalid; the agent must request fresh tokens.'
            : 'LumoAuth revoked the agent’s tokens, approvals, and gateway keys and queued an outbound CAEP session-revoked SET.',
        docsHref: DOCS.killSwitch,
      });

      return res.json({ ok: true, agentId: targetId, status: nextStatus, response: answer.data });
    } catch (error) {
      const status = error.status && error.status >= 400 && error.status < 600 ? error.status : 502;
      recordStep({
        title: `Agent kill-switch (${action}) failed`,
        state: 'failed',
        request: { method: 'POST', url: error.url || endpointPath },
        status,
        error: error.message,
        docsHref: DOCS.killSwitch,
      });
      return res.status(status).json({ error: 'kill_switch_failed', message: error.message });
    }
  });

  // ── 8. Device posture ABAC check via @lumoauth/backend ──────────────────────
  app.post('/api/device-posture/check', async (req, res) => {
    const accessToken = req.session?.__lumoAuth?.tokens?.access_token;
    if (!config.authReady || !accessToken) {
      return res.status(401).json({
        error: 'sign_in_required',
        message: 'Sign in with LumoAuth first (scope abac:read) to evaluate device posture for your managed device.',
      });
    }
    const targetId = String(req.body?.agentId || config.agentId || 'watchfloor-agent');
    const backend = new LumoAuthBackend({
      baseUrl: config.baseUrl,
      orgId: config.orgId,
      secretKey: accessToken,
      cache: false,
      fetch: fetchImpl,
    });

    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const decision = await backend.abac.check({
          resourceType: 'agent',
          resourceId: targetId,
          action: 'suspend',
        });
        recordStep({
          title: `Evaluated device posture (${decision.allowed ? 'compliant' : 'denied'})`,
          state: decision.allowed ? 'done' : 'failed',
          request: { method: 'POST', url: `${config.issuer}/abac/check` },
          status: 200,
          note: decision.reason || 'Evaluated device.trusted and device.compliant attributes.',
          docsHref: DOCS.devicePosture,
        });
        return res.json({ ok: true, decision });
      } catch (error) {
        if (error instanceof LumoAuthRateLimitError && attempt < 3) {
          const waitSec = error.retryAfter ?? 2 ** (attempt - 1);
          await sleep(waitSec * 1000);
          continue;
        }
        const status = error?.statusCode || 502;
        recordStep({
          title: 'Device posture check failed',
          state: 'failed',
          request: { method: 'POST', url: `${config.issuer}/abac/check` },
          status,
          error: error instanceof Error ? error.message : String(error),
          docsHref: DOCS.devicePosture,
        });
        return res.status(status).json({ error: 'device_posture_error', message: error.message });
      }
    }
    return res.status(429).json({ error: 'rate_limited', message: 'Rate limit exceeded during device posture check.' });
  });

  // ── 9. Audit log explorer (Admin API with HTTP 429 retry) ───────────────────
  app.get('/api/audit-logs', async (req, res) => {
    const limit = Math.min(Math.max(Number(req.query.limit || 15) || 15, 1), 50);
    const eventType = typeof req.query.eventType === 'string' ? req.query.eventType.trim() : '';
    const params = new URLSearchParams({ limit: String(limit) });
    if (eventType) params.set('eventType', eventType);

    try {
      const answer = await adminApiCall(config, 'GET', `/admin/audit-logs?${params.toString()}`, undefined, fetchImpl);
      const rows = Array.isArray(answer.data) ? answer.data : (answer.data?.data ?? []);
      recordStep({
        title: `Loaded ${rows.length} LumoAuth audit log entry(ies)`,
        state: 'done',
        request: { method: 'GET', url: answer.url },
        status: answer.status,
        note: eventType ? `Filtered by eventType=${eventType}.` : 'Latest organization security and authentication events.',
        docsHref: DOCS.auditLogs,
      });
      return res.json({ ok: true, entries: rows });
    } catch (error) {
      const status = error.status && error.status >= 400 && error.status < 600 ? error.status : 502;
      recordStep({
        title: 'Audit log query failed',
        state: 'failed',
        request: { method: 'GET', url: error.url || '/admin/audit-logs' },
        status,
        error: error.message,
        docsHref: DOCS.auditLogs,
      });
      return res.status(status).json({ error: 'audit_logs_error', message: error.message });
    }
  });

  // ── 10. Local cryptographic self-test across webhook, CAEP SET, and OCSF ────
  app.post('/api/self-test', async (_req, res) => {
    const testSecret = isConfigured(config.webhookSecret)
      ? config.webhookSecret
      : `whsec_selftest_${randomBytes(12).toString('hex')}`;

    // A) Signed threat.incident.opened webhook round-trip
    const webhookPayload = Buffer.from(
      JSON.stringify({
        event: 'threat.incident.opened',
        timestamp: new Date().toISOString(),
        tenant: config.orgId || 'sandbox-northwind',
        data: {
          target_id: 'inc_demo_spray_001',
          target_name: 'Password spraying from 203.0.113.42',
          metadata: {
            incident_type: 'password_spraying',
            severity: 'high',
            accounts_tried: 5,
            failed_attempts: 5,
            response_applied: 'block_sources',
            source: 'local-self-test',
          },
        },
      }),
      'utf8',
    );
    const signedHook = signWebhookPayload(webhookPayload, testSecret);
    const verifiedHook = verifyWebhookSignature(signedHook.header, webhookPayload, testSecret);
    if (!verifiedHook) {
      return res.status(500).json({ ok: false, error: 'webhook_self_test_failed' });
    }
    seenDeliveries.add(verifiedHook.deliveryId);
    webhookEvents.unshift({
      deliveryId: verifiedHook.deliveryId,
      event: 'threat.incident.opened',
      verificationMode: 'hmac-sha256 (self-test)',
      receivedAt: new Date().toISOString(),
      targetId: 'inc_demo_spray_001',
      targetName: 'Password spraying from 203.0.113.42',
      severity: 'high',
      incidentType: 'password_spraying',
      metadata: { accounts_tried: 5, response_applied: 'block_sources' },
    });
    if (webhookEvents.length > 40) webhookEvents.pop();

    // B) Signed CAEP session-revoked SET verified against our own JWKS
    const demoSet = transmitter.buildSessionRevokedSet({
      issuer: config.ssfInboundIssuer,
      audience: config.ssfAudience,
      agentId: config.agentId || 'agt_watchfloor_demo',
      reason: 'Self-test: Watchfloor Triage Agent suspended via kill switch',
    });
    const localJwks = createLocalJWKSet(transmitter.getPublicJwks());
    const verifiedSet = await jwtVerify(demoSet.jwt, localJwks, {
      issuer: config.ssfInboundIssuer,
      audience: config.ssfAudience,
      typ: 'secevent+jwt',
    });
    outboundSets.unshift({
      jti: String(verifiedSet.payload.jti),
      receivedAt: new Date().toISOString(),
      eventTypes: Object.keys(verifiedSet.payload.events || {}),
      subject: verifiedSet.payload.sub_id?.sub || 'agent_demo',
      subId: verifiedSet.payload.sub_id,
      header: verifiedSet.protectedHeader,
      payload: verifiedSet.payload,
      selfTest: true,
    });
    if (outboundSets.length > 30) outboundSets.pop();

    // C) Sample OCSF 1.3 authentication failure event
    const sampleOcsf = normalizeOcsfPayload({
      class_uid: 3002,
      severity_id: 3,
      status_id: 2,
      status: 'failure',
      time: Date.now(),
      message: 'Failed password login for spray-test-1@northwind-labs.example',
      metadata: {
        uid: `ocsf_selftest_${randomBytes(4).toString('hex')}`,
        version: '1.3.0',
        labels: ['event_type:login.failed'],
      },
      actor: { user: { name: `spray-test-1@${config.domain}` } },
      src_endpoint: { ip: '203.0.113.0/24' },
    });
    ocsfEvents.unshift(sampleOcsf[0]);
    if (ocsfEvents.length > 50) ocsfEvents.pop();

    recordStep({
      title: 'Ran local cryptographic self-test (Webhook + CAEP SET + OCSF)',
      state: 'done',
      request: { method: 'POST', url: '/api/self-test' },
      status: 200,
      note: 'Verified HMAC-SHA256 webhook signature, ES256 CAEP session-revoked SET against GET /ssf/jwks.json, and OCSF 1.3 normalization.',
      decodedToken: { header: verifiedSet.protectedHeader, payload: verifiedSet.payload },
      docsHref: DOCS.sharedSignals,
    });

    return res.json({
      ok: true,
      webhookDeliveryId: verifiedHook.deliveryId,
      setJti: verifiedSet.payload.jti,
      ocsfId: sampleOcsf[0].id,
    });
  });

  // ── 11. SOC HTML dashboard ──────────────────────────────────────────────────
  const dashboardPath = path.join(__dirname, 'dashboard.html');
  app.get('/', (_req, res) => {
    res.sendFile(dashboardPath);
  });

  return { app, config, transmitter };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  loadDotEnv();
  const { app, config } = createApp(process.env);
  app.listen(config.port, () => {
    console.log(`Watchfloor SOC receiver listening on http://localhost:${config.port}`);
    console.log(`  Dashboard        : http://localhost:${config.port}/`);
    console.log(`  Webhook endpoint : POST http://localhost:${config.port}/webhooks/lumoauth`);
    console.log(`  Outbound SSF     : POST http://localhost:${config.port}/ssf/receive`);
    console.log(`  Inbound JWKS     : GET  http://localhost:${config.port}/ssf/jwks.json`);
    console.log(`  OCSF SIEM sink   : POST http://localhost:${config.port}/siem/ocsf`);
    if (config.missingRequired.length > 0) {
      console.log(`  Setup needed     : missing ${config.missingRequired.map((m) => m.name).join(', ')} (open the dashboard for portal links)`);
    }
  });
}
