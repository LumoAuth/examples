/**
 * In-memory ring buffer of verified LumoAuth webhook deliveries received at
 * POST /api/webhooks/lumoauth so the Lead Audit view displays events live.
 */
import 'server-only';

export interface StoredWebhookEvent {
  id: string;
  receivedAt: string;
  event: string;
  summary: string;
  data: Record<string, unknown>;
}

const MAX_EVENTS = 50;
const events: StoredWebhookEvent[] = [];

export function recordWebhookEvent(entry: StoredWebhookEvent): void {
  // LumoAuth sends a delivery again when it got no answer.
  if (events.some((known) => known.id === entry.id)) return;
  events.unshift(entry);
  if (events.length > MAX_EVENTS) {
    events.length = MAX_EVENTS;
  }
}

export function listWebhookEvents(): StoredWebhookEvent[] {
  return [...events];
}
