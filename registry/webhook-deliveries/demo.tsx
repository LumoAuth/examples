import * as React from 'react';

import { WebhookDeliveries, fromDelivery, fromDeliveryDetail } from '@/components/webhook-deliveries';

// Rows of `GET /admin/webhooks/{webhookId}/deliveries`.
const rows = [
  { id: '468', webhook_id: 49, delivery_id: 'dc8a2364eaa5433f8e36d0546d3d7bb2', event_name: 'organization.member.added', status: 'success', attempt_count: 1, last_status_code: 200, last_error: null, next_attempt_at: null, created_at: '2026-11-27T10:41:02Z' },
  { id: '466', webhook_id: 49, delivery_id: 'eac2cdb91f51ea84d22eccb62de64c7f', event_name: 'jit.approval_required', status: 'failed', attempt_count: 2, last_status_code: 502, last_error: null, next_attempt_at: '2026-11-27T10:46:00Z', created_at: '2026-11-27T10:39:35Z' },
  { id: '431', webhook_id: 49, delivery_id: '77a0b1c94be2d05f6638ac1f90e5d214', event_name: 'user.created', status: 'dead_lettered', attempt_count: 8, last_status_code: null, last_error: 'Connection timed out', next_attempt_at: null, created_at: '2026-11-25T22:14:10Z' },
];

// `data` of `GET /admin/webhooks/{webhookId}/deliveries/{deliveryId}`.
const detail = {
  attempts: [
    { at: '2026-11-27T10:39:36Z', error: null, status_code: 502 },
    { at: '2026-11-27T10:40:46Z', error: null, status_code: 502 },
  ],
  last_response_body: 'Bad gateway',
  payload: {
    request_id: 'jit_36ebc9069c547c5f9f88c25df6a64164',
    agent_name: 'Invoice Copilot',
    summary: 'Invoice Copilot wants to send on invoice INV-9',
    risk_level: 'low',
    requested_ttl: 300,
  },
};

const wait = () => new Promise<void>((resolve) => setTimeout(resolve, 600));

export default function Demo() {
  return (
    <WebhookDeliveries
      deliveries={rows.map(fromDelivery)}
      loadDetail={async () => { await wait(); return fromDeliveryDetail(detail); }}
      onReplay={wait}
    />
  );
}

export function States() {
  return (
    <div className="grid w-full grid-cols-1 max-w-2xl gap-4">
      <WebhookDeliveries deliveries={[{ ...fromDelivery(rows[0]), status: 'pending', attempts: 0, statusCode: null }]} />
      <WebhookDeliveries
        deliveries={[fromDelivery(rows[2])]}
        onReplay={() => Promise.reject(new Error('You do not have permission to send an event again.'))}
      />
      <WebhookDeliveries deliveries={[]} />
    </div>
  );
}
