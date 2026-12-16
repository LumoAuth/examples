// Checks on everything that arrives from outside, and the mapping of OCSF events.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { jwtVerify } from 'jose';

export const MAX_WEBHOOK_AGE_SECONDS = 300;

/**
 * Checks an `X-LumoAuth-Signature` header: `kid=…,t=<seconds>,id=<delivery>,v1=<hex>`.
 * The signature covers `<t>.<id>.` and the exact bytes of the body.
 * Returns the delivery ID, or null when the signature is wrong or too old.
 */
export function verifyWebhookSignature(header, rawBody, secret, now = Date.now()) {
  if (!header || !secret) return null;
  const fields = Object.fromEntries(
    String(header).split(',').map((part) => {
      const at = part.indexOf('=');
      return [part.slice(0, at).trim(), part.slice(at + 1).trim()];
    }),
  );
  const { t, id, v1 } = fields;
  if (!t || !id || !/^[0-9a-f]{64}$/i.test(v1 ?? '')) return null;
  if (!(Math.abs(now / 1000 - Number(t)) <= MAX_WEBHOOK_AGE_SECONDS)) return null;
  const expected = createHmac('sha256', secret).update(`${t}.${id}.`).update(rawBody).digest();
  return timingSafeEqual(Buffer.from(v1, 'hex'), expected) ? id : null;
}

/** Compares `Authorization: Bearer <token>` with the expected token in constant time. */
export function verifyBearer(header, token) {
  if (!token || typeof header !== 'string') return false;
  const digest = (value) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(header.trim()), digest(`Bearer ${token}`));
}

/** Verifies a security event token that LumoAuth pushed: signature, `iss`, `aud` and `typ`. */
export async function verifySecurityEvent(jwt, { jwks, issuer, audience }) {
  const { payload, protectedHeader } = await jwtVerify(jwt, jwks, {
    issuer,
    audience,
    typ: 'secevent+jwt',
    requiredClaims: ['jti', 'iat'],
  });
  return { header: protectedHeader, payload };
}

const OCSF_SEVERITY = { 1: 'info', 2: 'low', 3: 'medium', 4: 'high', 5: 'critical' };

/** Maps OCSF 1.3 events (one object, or `{"events": [...]}`) to the rows of the console. */
export function readOcsf(body) {
  const events = Array.isArray(body?.events) ? body.events : [body];
  return events
    .filter((event) => event && typeof event === 'object' && event.class_uid)
    .map((event) => {
      const labels = Array.isArray(event.metadata?.labels) ? event.metadata.labels : [];
      const type = labels.find((label) => typeof label === 'string' && label.startsWith('event_type:'));
      const time = new Date(event.metadata?.original_time ?? event.time ?? Date.now());
      return {
        source: 'OCSF',
        id: event.metadata?.uid ?? null,
        time: (Number.isNaN(time.getTime()) ? new Date() : time).toISOString(),
        eventType: type ? type.slice('event_type:'.length) : (event.activity_name ?? 'audit event'),
        severity: OCSF_SEVERITY[event.severity_id] ?? 'info',
        status: event.status ?? null,
        message: event.message ?? '',
        actor: event.actor?.user?.name ?? event.actor?.user?.email_addr ?? null,
        sourceIp: event.src_endpoint?.ip ?? null,
      };
    });
}

/** Builds the OTLP log record that the console forwards to the collector. */
export function toOtlp(row) {
  const severity = { info: [9, 'INFO'], low: [10, 'INFO2'], medium: [13, 'WARN'], high: [17, 'ERROR'], critical: [21, 'FATAL'] };
  const [severityNumber, severityText] = severity[row.severity];
  const attributes = {
    'event.name': row.eventType,
    'event.outcome': row.status,
    'enduser.name': row.actor,
    'client.address': row.sourceIp,
    'ocsf.metadata.uid': row.id,
  };
  return {
    resourceLogs: [{
      resource: { attributes: [{ key: 'service.name', value: { stringValue: 'watchfloor-ocsf' } }] },
      scopeLogs: [{
        scope: { name: 'watchfloor' },
        logRecords: [{
          timeUnixNano: String(BigInt(Date.parse(row.time)) * 1_000_000n),
          severityNumber,
          severityText,
          body: { stringValue: row.message },
          attributes: Object.entries(attributes)
            .filter(([, value]) => value)
            .map(([key, value]) => ({ key, value: { stringValue: String(value) } })),
        }],
      }],
    }],
  };
}

/** Reads one line of the file that the collector writes. */
export function readOtlpLine(line) {
  const doc = JSON.parse(line);
  return (doc.resourceLogs ?? []).flatMap((resource) => {
    const service = resource.resource?.attributes?.find((a) => a.key === 'service.name')?.value?.stringValue;
    return (resource.scopeLogs ?? []).flatMap((scope) => (scope.logRecords ?? []).map((record) => {
      const attributes = Object.fromEntries((record.attributes ?? []).map((a) => [a.key, Object.values(a.value ?? {})[0]]));
      return {
        source: 'collector',
        service: service ?? null,
        time: new Date(Number(BigInt(record.timeUnixNano ?? 0) / 1_000_000n)).toISOString(),
        eventType: attributes['event.name'] ?? 'audit event',
        severity: (record.severityText ?? 'info').toLowerCase(),
        status: attributes['event.outcome'] ?? null,
        message: record.body?.stringValue ?? '',
        actor: attributes['enduser.name'] ?? null,
        sourceIp: attributes['client.address'] ?? null,
      };
    }));
  });
}
