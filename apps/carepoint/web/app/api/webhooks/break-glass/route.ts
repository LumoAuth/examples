// Receives the alerts of the Records API, and the events of a LumoAuth webhook
// such as `mfa.challenge.succeeded`. Both are signed with HMAC-SHA256 over
// `${t}.${id}.${body}`, as the webhook page of the LumoAuth documentation says.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { getCarepointConfig } from '@/lib/config';
import { hasSeenDelivery, recordWebhookAlert } from '@/lib/webhook-store';

const MAX_AGE_SECONDS = 300;

function verifySignatureHeader(
  header: string | null,
  rawBody: Buffer,
  secret: string,
): string | null {
  if (!header || !secret) return null;
  const fields: Record<string, string> = {};
  for (const part of header.split(',')) {
    const at = part.indexOf('=');
    if (at > 0) {
      fields[part.slice(0, at).trim()] = part.slice(at + 1).trim();
    }
  }
  if (!fields.t || !fields.id || !fields.v1) return null;
  const age = Math.abs(Date.now() / 1000 - Number(fields.t));
  if (!Number.isFinite(age) || age > MAX_AGE_SECONDS) return null;

  const expected = createHmac('sha256', secret)
    .update(`${fields.t}.${fields.id}.`)
    .update(rawBody)
    .digest();
  const given = Buffer.from(fields.v1, 'hex');
  if (given.length !== expected.length) return null;
  return timingSafeEqual(given, expected) ? fields.id : null;
}

export async function POST(request: Request): Promise<Response> {
  const cfg = getCarepointConfig();
  const secret = cfg.webhookSecret;

  const rawBuffer = Buffer.from(await request.arrayBuffer());
  const sigHeader = request.headers.get('x-lumoauth-signature');
  const prevSigHeader = request.headers.get('x-lumoauth-signature-previous');

  const deliveryId =
    verifySignatureHeader(sigHeader, rawBuffer, secret) ??
    verifySignatureHeader(prevSigHeader, rawBuffer, secret);
  if (!deliveryId) {
    return Response.json({ error: 'invalid_signature' }, { status: 401 });
  }

  if (hasSeenDelivery(deliveryId)) {
    // Acknowledge duplicate deliveries with 200 so LumoAuth stops retrying.
    return Response.json({ received: true, duplicate: true, deliveryId });
  }

  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(rawBuffer.toString('utf8')) as Record<string, unknown>;
  } catch {
    return Response.json({ error: 'invalid_json' }, { status: 400 });
  }

  const data = (parsed.data as Record<string, unknown> | undefined) ?? parsed;
  // The signature covers the body, so the event name comes from there and not from a header.
  const eventName = String(parsed.event ?? 'unknown');
  const isBreakGlass = eventName === 'carepoint.break_glass.granted';
  const summary = isBreakGlass
    ? `${String(data.clinician_name ?? 'Clinician')} invoked 1-hour break-glass on ${String(
        data.record_id ?? 'record',
      )}: "${String(data.reason ?? '')}"`
    : `LumoAuth event ${eventName} (${String(data.target_id ?? data.actor_name ?? deliveryId)})`;

  recordWebhookAlert({
    deliveryId,
    event: eventName,
    receivedAt: new Date().toISOString(),
    source: isBreakGlass ? 'carepoint' : 'lumoauth',
    summary,
  });

  return Response.json({ received: true, deliveryId, event: eventName });
}
