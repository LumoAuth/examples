import 'server-only';

export interface ReceivedWebhookAlert {
  deliveryId: string;
  event: string;
  receivedAt: string;
  verifiedSignature: boolean;
  source: 'lumoauth' | 'carepoint';
  summary: string;
  payload: Record<string, unknown>;
}

const MAX_STORED_ALERTS = 50;

// Persist in globalThis across Next.js dev hot reloads.
const globalStore = globalThis as unknown as {
  __carepointWebhookAlerts?: ReceivedWebhookAlert[];
  __carepointWebhookSeen?: Set<string>;
};

const alerts = (globalStore.__carepointWebhookAlerts ??= []);
const seenIds = (globalStore.__carepointWebhookSeen ??= new Set<string>());

export function hasSeenDelivery(deliveryId: string): boolean {
  return seenIds.has(deliveryId);
}

export function recordWebhookAlert(alert: ReceivedWebhookAlert): void {
  seenIds.add(alert.deliveryId);
  alerts.unshift(alert);
  if (alerts.length > MAX_STORED_ALERTS) {
    alerts.length = MAX_STORED_ALERTS;
  }
}

export function listWebhookAlerts(): ReceivedWebhookAlert[] {
  return [...alerts];
}
