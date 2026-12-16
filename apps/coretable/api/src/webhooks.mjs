// Signed LumoAuth webhook receiver for Coretable.
//
// Verifies HMAC-SHA256 signatures over `${t}.${id}.${rawBody}` (supporting both
// `X-LumoAuth-Signature` and `X-LumoAuth-Signature-Previous` for 24-hour key
// rotation), deduplicates delivery IDs, replies 200 immediately, and syncs
// organization/user lifecycle events into Coretable's local store.

import { createHmac, timingSafeEqual } from 'node:crypto';
import { ensureWorkspace, recordWebhookEvent, store } from './store.mjs';

const MAX_AGE_SECONDS = 300;
const seenDeliveries = new Set();

const DOCS_WEBHOOKS = 'https://docs.lumoauth.dev/user-guide/integrations/webhooks';

/**
 * Verifies one `X-LumoAuth-Signature` (or `-Previous`) header against raw body bytes.
 * Returns the delivery ID on success, or null when invalid or stale.
 */
export function verifyLumoAuthSignature(header, rawBody, secret) {
  if (!header || !secret) return null;

  const fields = Object.fromEntries(
    header.split(',').map((field) => {
      const idx = field.indexOf('=');
      return idx === -1 ? [field.trim(), ''] : [field.slice(0, idx).trim(), field.slice(idx + 1).trim()];
    }),
  );

  if (!fields.t || !fields.id || !fields.v1) return null;

  const timestamp = Number(fields.t);
  if (!Number.isFinite(timestamp) || Math.abs(Date.now() / 1000 - timestamp) > MAX_AGE_SECONDS) {
    return null;
  }

  const expected = createHmac('sha256', secret)
    .update(`${fields.t}.${fields.id}.`)
    .update(rawBody)
    .digest();

  const given = Buffer.from(fields.v1, 'hex');
  if (given.length !== expected.length) return null;

  return timingSafeEqual(given, expected) ? fields.id : null;
}

/** The user that a `user.*`, `session.revoked` or `token.revoked` event is about, or null. */
function targetUserId(data) {
  return data.target_type === 'user' && data.target_id ? String(data.target_id) : null;
}

/** Applies verified `organization.*` and `user.*` events to local workspace state. */
function applyEvent(eventName, deliveryId, envelope) {
  const data = envelope?.data ?? envelope ?? {};
  const timestamp = envelope?.timestamp ?? new Date().toISOString();
  let action = 'recorded';

  if (eventName === 'organization.created' || eventName === 'organization.updated') {
    const slug = data.slug;
    const name = data.name ?? slug;
    if (slug) {
      const ws = ensureWorkspace(slug, name);
      ws.name = name || ws.name;
      ws.active = data.isActive ?? true;
      ws.updatedAt = timestamp;
      action = `synced workspace "${slug}"`;
    }
  } else if (eventName === 'organization.deleted') {
    const slug = data.slug;
    if (slug && store.workspaces.has(slug)) {
      store.workspaces.get(slug).active = false;
      action = `archived workspace "${slug}"`;
    }
  } else if (eventName === 'organization.member.added' || eventName === 'organization.invitation.accepted') {
    const slug = data.organization?.slug;
    const userId = data.userId;
    if (slug && userId) {
      store.removedMemberships.delete(`${slug}:${userId}`);
      action = `activated membership for user ${userId} in "${slug}"`;
    }
  } else if (eventName === 'organization.member.removed') {
    const slug = data.organization?.slug;
    const userId = data.userId;
    if (slug && userId) {
      store.removedMemberships.set(`${slug}:${userId}`, { at: timestamp });
      action = `revoked access for user ${userId} in "${slug}"`;
    }
  } else if (eventName === 'user.blocked' || eventName === 'user.deleted') {
    const userId = targetUserId(data);
    if (userId) {
      store.revokedUsers.set(userId, { reason: eventName, at: timestamp, blocksUser: true });
      action = `ended access for user ${userId}`;
    }
  } else if (eventName === 'user.unblocked') {
    const userId = targetUserId(data);
    if (userId) {
      store.revokedUsers.delete(userId);
      action = `restored access for user ${userId}`;
    }
  } else if (eventName === 'session.revoked' || eventName === 'token.revoked') {
    // An ordinary sign-out sends these events without a target user. Only an event
    // that names a user ends that person's tokens here.
    const userId = targetUserId(data);
    if (userId && !store.revokedUsers.get(userId)?.blocksUser) {
      store.revokedUsers.set(userId, { reason: eventName, at: timestamp, blocksUser: false });
      action = `ended the earlier sessions of user ${userId}`;
    }
  }

  recordWebhookEvent({
    deliveryId,
    event: eventName,
    receivedAt: new Date().toISOString(),
    action,
    summary: {
      organization: data.organization?.slug ?? data.slug ?? null,
      userId: targetUserId(data) ?? (data.userId ? String(data.userId) : null),
      email: data.email ?? data.metadata?.email ?? null,
      role: data.role?.slug ?? data.role ?? null,
    },
  });

  console.log(
    `[webhook] ${eventName} delivery=${deliveryId} -> ${action} (${DOCS_WEBHOOKS})`,
  );
}

/**
 * Express route handler mounted on `POST /webhooks` with `express.raw({ type: 'application/json' })`.
 */
export function createWebhookHandler({ secret }) {
  return function webhookHandler(req, res) {
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from(String(req.body ?? ''), 'utf8');
    const sigHeader = req.get('X-LumoAuth-Signature');
    const prevSigHeader = req.get('X-LumoAuth-Signature-Previous');

    // Anyone can send a request to this address. Only a valid signature proves the sender.
    if (!sigHeader) {
      return res.status(401).json({
        error: 'missing_signature',
        error_description: 'Missing X-LumoAuth-Signature header.',
      });
    }
    const deliveryId =
      verifyLumoAuthSignature(sigHeader, rawBody, secret) ??
      verifyLumoAuthSignature(prevSigHeader, rawBody, secret);
    if (!deliveryId) {
      return res.status(401).json({
        error: 'invalid_signature',
        error_description: 'Webhook signature did not match LUMOAUTH_WEBHOOK_SECRET or timestamp exceeded 300s.',
      });
    }

    const eventName = req.get('X-LumoAuth-Event') || 'unknown';

    if (seenDeliveries.has(deliveryId)) {
      return res.status(200).json({ received: true, duplicate: true });
    }
    seenDeliveries.add(deliveryId);

    // Reply within LumoAuth's 5-second delivery timeout before running app work.
    res.status(200).json({ received: true, deliveryId, event: eventName });

    setImmediate(() => {
      try {
        const envelope = JSON.parse(rawBody.toString('utf8'));
        applyEvent(eventName, deliveryId, envelope);
      } catch (err) {
        console.error(`[webhook] failed to parse JSON for delivery ${deliveryId}:`, err instanceof Error ? err.message : err);
      }
    });
  };
}
