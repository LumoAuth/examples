// React to the incidents of threat detection in your own systems: a webhook
// receiver for threat.incident.opened and threat.incident.resolved.
//
//   node operations/alerts-and-threats/js/incidents.mjs
import { createHmac, timingSafeEqual } from 'node:crypto';
import express from 'express';

const secret = process.env.LUMOAUTH_WEBHOOK_SECRET;
const port = Number(process.env.PORT ?? 3000);

if (!secret) {
  console.error('Set LUMOAUTH_WEBHOOK_SECRET to the signing secret of the webhook.');
  process.exit(1);
}

const seen = new Set();

/** Checks the signature header. Returns the delivery ID, or null. */
function verify(header, rawBody) {
  if (!header) return null;
  // The header is "kid=...,t=<unix time>,id=<delivery ID>,v1=<hex HMAC>".
  const fields = Object.fromEntries(
    header.split(',').map((field) => {
      const at = field.indexOf('=');
      return [field.slice(0, at), field.slice(at + 1)];
    }),
  );
  if (!fields.t || !fields.id || !fields.v1) return null;
  if (Math.abs(Date.now() / 1000 - Number(fields.t)) > 300) return null;
  const expected = createHmac('sha256', secret).update(`${fields.t}.${fields.id}.`).update(rawBody).digest();
  const given = Buffer.from(fields.v1, 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected) ? fields.id : null;
}

const app = express();

app.post('/webhooks', express.raw({ type: 'application/json' }), (req, res) => {
  const deliveryId = verify(req.get('X-LumoAuth-Signature'), req.body);
  if (!deliveryId) return res.status(401).json({ error: 'invalid_signature' });

  res.json({ received: true });
  if (seen.has(deliveryId)) return;
  seen.add(deliveryId);

  const { event, data } = JSON.parse(req.body.toString('utf8'));
  // The incident is the target of the event. Its type and severity are in
  // the metadata. The event carries counts, not the accounts or the addresses.
  const incident = { id: data.target_id, title: data.target_name, ...data.metadata };

  if (event === 'threat.incident.opened') opened(incident);
  if (event === 'threat.incident.resolved') resolved(incident);
});

/** Replace the two functions with calls to your own systems. */
function opened(incident) {
  // A critical incident means that an attacking source signed in to an account.
  const action = incident.severity === 'critical' ? 'page the person on call' : 'open a ticket';
  console.log(`opened ${incident.incident_type} (${incident.severity}) ${incident.id}: ${action}`);
}

function resolved(incident) {
  // The resolution is "resolved", or "dismissed" for a false alarm.
  console.log(`${incident.resolution} ${incident.incident_type} ${incident.id}: close the ticket`);
}

app.listen(port, '127.0.0.1', () => console.log(`listening on http://localhost:${port}/webhooks`));
