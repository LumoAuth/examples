/**
 * In-memory ring buffer of verified LumoAuth webhook deliveries received at
 * POST /api/webhooks/lumoauth so the Lead Audit view displays events live.
 */
import 'server-only';

export interface StoredWebhookEvent {
  id: string;
  receivedAt: string;
  event: string;
  verified: boolean;
  summary: string;
  data: Record<string, unknown>;
}

const MAX_EVENTS = 50;
const events: StoredWebhookEvent[] = [];

export function recordWebhookEvent(entry: StoredWebhookEvent): void {
  events.unshift(entry);
  if (events.length > MAX_EVENTS) {
    events.length = MAX_EVENTS;
  }
}

export function listWebhookEvents(): StoredWebhookEvent[] {
  return [...events];
}
