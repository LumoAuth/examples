// Receives LumoAuth webhooks for approval lifecycle and agent suspension events.
// Accepts a delivery only with a valid `X-LumoAuth-Signature` (HMAC-SHA256 over
// `<t>.<id>.<rawBody>`) that is at most five minutes old.
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { recordWebhookEvent } from '@/lib/webhook-store';

const MAX_AGE_SECONDS = 300;

function verifySignature(rawBody: string, header: string, secret: string): boolean {
  if (!header) return false;
  const parts = Object.fromEntries(
    header.split(',').map((field) => {
      const eq = field.indexOf('=');
      return eq === -1 ? [field.trim(), ''] : [field.slice(0, eq).trim(), field.slice(eq + 1).trim()];
    }),
  );
  if (!parts.t || !parts.id || !parts.v1) return false;
  if (!(Math.abs(Date.now() / 1000 - Number(parts.t)) <= MAX_AGE_SECONDS)) return false;
  const expected = createHmac('sha256', secret)
    .update(`${parts.t}.${parts.id}.${rawBody}`)
    .digest();
  const given = Buffer.from(parts.v1, 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export async function POST(request: Request) {
  const rawBody = await request.text();
  const secret = process.env.LUMOAUTH_WEBHOOK_SECRET;
  const signature = request.headers.get('x-lumoauth-signature') ?? '';

  if (!secret) {
    return NextResponse.json({ error: 'LUMOAUTH_WEBHOOK_SECRET is not set.' }, { status: 503 });
  }
  if (!verifySignature(rawBody, signature, secret)) {
    return NextResponse.json({ error: 'Invalid webhook signature.' }, { status: 401 });
  }

  let parsed: { event?: string; data?: Record<string, unknown> };
  try {
    parsed = JSON.parse(rawBody) as { event?: string; data?: Record<string, unknown> };
  } catch {
    return NextResponse.json({ error: 'Invalid JSON payload.' }, { status: 400 });
  }

  const event = parsed.event ?? 'unknown';
  const data = parsed.data ?? {};
  const metadata = (data.metadata ?? {}) as Record<string, unknown>;
  const summary =
    event === 'agent.revoked' || (event === 'agent.updated' && metadata.status && metadata.status !== 'active')
      ? `Agent ${String(data.target_id ?? 'Haven')} is now ${String(metadata.status ?? 'revoked')}`
      : event.startsWith('jit.')
        ? `${event} for ${String(data.target_id ?? metadata.request_id ?? 'JIT request')}`
        : event;

  recordWebhookEvent({
    id: request.headers.get('x-lumoauth-delivery') ?? randomUUID(),
    receivedAt: new Date().toISOString(),
    event,
    summary,
    data,
  });

  return new Response(null, { status: 204 });
}
