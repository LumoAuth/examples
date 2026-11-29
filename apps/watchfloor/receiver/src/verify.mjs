// Cryptographic verification, JWT/SET inspection, and OCSF normalization helpers
// for Watchfloor's Express receiver.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { jwtVerify } from 'jose';

export const MAX_WEBHOOK_AGE_SECONDS = 300;

/**
 * Verifies a LumoAuth `X-LumoAuth-Signature` (or `X-LumoAuth-Signature-Previous`) header.
 *
 * Header format: `kid=<key>,t=<unix_seconds>,id=<delivery_id>,v1=<hex_hmac_sha256>`
 * Signed message: `${t}.${id}.` concatenated with the exact raw request body bytes.
 *
 * Returns `{ deliveryId, keyId, timestamp }` when valid, or `null` otherwise.
 */
export function verifyWebhookSignature(header, rawBody, secret, nowMs = Date.now()) {
  if (!header || !secret) return null;
  const fields = Object.fromEntries(
    String(header)
      .split(',')
      .map((part) => {
        const eq = part.indexOf('=');
        return eq === -1 ? [part.trim(), ''] : [part.slice(0, eq).trim(), part.slice(eq + 1).trim()];
      }),
  );
  if (!fields.t || !fields.id || !fields.v1) return null;

  const timestamp = Number(fields.t);
  if (!Number.isFinite(timestamp) || Math.abs(nowMs / 1000 - timestamp) > MAX_WEBHOOK_AGE_SECONDS) {
    return null;
  }

  const bodyBuf = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody ?? ''), 'utf8');
  const expected = createHmac('sha256', secret)
    .update(`${fields.t}.${fields.id}.`)
    .update(bodyBuf)
    .digest();

  if (!/^[0-9a-fA-F]+$/.test(fields.v1) || fields.v1.length % 2 !== 0) {
    return null;
  }
  const given = Buffer.from(fields.v1, 'hex');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return null;
  }
  return {
    deliveryId: fields.id,
    keyId: fields.kid || 'v1',
    timestamp,
  };
}

/**
 * Creates a valid LumoAuth webhook signature header for local self-tests and E2E checks.
 */
export function signWebhookPayload(
  rawBody,
  secret,
  { deliveryId = `dlv_${randomBytes(8).toString('hex')}`, keyId = 'v1', timestamp = Math.floor(Date.now() / 1000) } = {},
) {
  const bodyBuf = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody ?? ''), 'utf8');
  const v1 = createHmac('sha256', secret)
    .update(`${timestamp}.${deliveryId}.`)
    .update(bodyBuf)
    .digest('hex');
  return {
    deliveryId,
    timestamp,
    header: `kid=${keyId},t=${timestamp},id=${deliveryId},v1=${v1}`,
  };
}

/**
 * Constant-time check of `Authorization: Bearer <token>` against an expected secret.
 */
export function verifyBearerToken(authHeader, expectedToken) {
  if (!expectedToken || typeof authHeader !== 'string') return false;
  const expected = Buffer.from(`Bearer ${expectedToken}`, 'utf8');
  const given = Buffer.from(authHeader.trim(), 'utf8');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * Decodes a compact JWT/SET header and payload for the "How this works" inspector.
 * Never returns the raw token string or signature segment.
 */
export function decodeJwtParts(token) {
  if (typeof token !== 'string') return null;
  const parts = token.trim().split('.');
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
 * Verifies an outbound RFC 8417 Security Event Token (SET) pushed by LumoAuth.
 * Enforces `typ: 'secevent+jwt'`, `iss`, `aud`, and asymmetric signature via JWKS.
 */
export async function verifyOutboundSet(setJwt, { jwks, issuer, audience }) {
  const { payload, protectedHeader } = await jwtVerify(setJwt, jwks, {
    issuer,
    audience,
    typ: 'secevent+jwt',
  });
  return { header: protectedHeader, payload };
}

const OCSF_CLASS_NAMES = {
  3001: 'Account Change',
  3002: 'Authentication',
  6003: 'API Activity',
};

const OCSF_SEVERITY_NAMES = {
  1: 'info',
  2: 'low',
  3: 'medium',
  4: 'high',
  5: 'critical',
};

/**
 * Normalizes one or more LumoAuth OCSF 1.3 events (bare object or `{"events":[...]}` envelope)
 * for display in Watchfloor's SIEM stream.
 */
export function normalizeOcsfPayload(body) {
  const list = Array.isArray(body?.events) ? body.events : body && typeof body === 'object' ? [body] : [];
  return list.map((ev) => {
    const classUid = Number(ev.class_uid || 6003);
    const severityId = Number(ev.severity_id || 1);
    const labels = Array.isArray(ev?.metadata?.labels) ? ev.metadata.labels : [];
    const eventTypeLabel = labels.find((l) => typeof l === 'string' && l.startsWith('event_type:'));
    return {
      id: ev?.metadata?.uid || `ocsf_${randomBytes(6).toString('hex')}`,
      source: 'ocsf-http',
      receivedAt: new Date().toISOString(),
      time: ev?.metadata?.original_time || (ev.time ? new Date(ev.time).toISOString() : new Date().toISOString()),
      classUid,
      className: OCSF_CLASS_NAMES[classUid] || `OCSF ${classUid}`,
      eventType: eventTypeLabel ? eventTypeLabel.slice('event_type:'.length) : (ev.activity_name || 'audit.event'),
      severity: OCSF_SEVERITY_NAMES[severityId] || 'info',
      status: ev.status || (ev.status_id === 1 ? 'success' : ev.status_id === 2 ? 'failure' : 'unknown'),
      message: ev.message || ev.activity_name || 'OCSF audit event',
      actor: ev?.actor?.user?.name || ev?.actor?.user?.email_addr || ev?.actor?.user?.uid || null,
      sourceIp: ev?.src_endpoint?.ip || null,
      correlationId: ev?.metadata?.correlation_uid || null,
    };
  });
}

/**
 * Converts a normalized OCSF event into an OTLP/HTTP JSON log record so Watchfloor
 * can mirror Generic HTTP (OCSF) deliveries into the local OpenTelemetry Collector.
 */
export function ocsfToOtlpPayload(summary) {
  const timeNano = String(BigInt(Date.parse(summary.time || summary.receivedAt) || Date.now()) * 1_000_000n);
  const sevMap = { info: [9, 'INFO'], low: [10, 'INFO2'], medium: [13, 'WARN'], high: [17, 'ERROR'], critical: [21, 'FATAL'] };
  const [severityNumber, severityText] = sevMap[summary.severity] || [9, 'INFO'];
  const attrs = [
    ['event.name', summary.eventType],
    ['event.outcome', summary.status],
    ['ocsf.class_uid', String(summary.classUid)],
    ['ocsf.class_name', summary.className],
    ['ocsf.metadata.uid', summary.id],
    ['enduser.name', summary.actor],
    ['client.address', summary.sourceIp],
    ['lumoauth.correlation_id', summary.correlationId],
  ]
    .filter(([, value]) => value !== null && value !== undefined && value !== '')
    .map(([key, value]) => ({ key, value: { stringValue: String(value) } }));

  return {
    resourceLogs: [
      {
        resource: {
          attributes: [
            { key: 'service.name', value: { stringValue: 'watchfloor-ocsf-bridge' } },
            { key: 'service.namespace', value: { stringValue: 'lumoauth' } },
          ],
        },
        scopeLogs: [
          {
            scope: { name: 'lumoauth.ocsf', version: '1.3.0' },
            logRecords: [
              {
                timeUnixNano: timeNano,
                observedTimeUnixNano: timeNano,
                severityNumber,
                severityText,
                body: { stringValue: summary.message },
                attributes: attrs,
              },
            ],
          },
        ],
      },
    ],
  };
}
