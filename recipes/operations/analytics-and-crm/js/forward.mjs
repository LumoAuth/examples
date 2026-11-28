// Forward sign-ups and sign-ins to a tool that has no LumoAuth connector.
// The receiver checks the signature of each webhook, answers at once, and
// then sends a small event to the inbound address of the tool.
//
//   node operations/analytics-and-crm/js/forward.mjs
import { createHmac, timingSafeEqual } from 'node:crypto';
import express from 'express';

const secret = process.env.LUMOAUTH_WEBHOOK_SECRET;
const forwardUrl = process.env.FORWARD_URL;
const port = Number(process.env.PORT ?? 3000);

if (!secret || !forwardUrl) {
  console.error('Set LUMOAUTH_WEBHOOK_SECRET and FORWARD_URL.');
  process.exit(1);
}

// The clocks of two servers differ a little. Five minutes is a common limit.
const MAX_AGE_SECONDS = 300;

// The delivery IDs that were handled. A real app keeps them in a store that
// all its instances share.
const seen = new Set();

/** Checks one signature header. Returns the delivery ID, or null. */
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
  if (Math.abs(Date.now() / 1000 - Number(fields.t)) > MAX_AGE_SECONDS) return null;
  const expected = createHmac('sha256', secret).update(`${fields.t}.${fields.id}.`).update(rawBody).digest();
  const given = Buffer.from(fields.v1, 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected) ? fields.id : null;
}

/**
 * What the tool receives. The person is named by the LumoAuth user ID. A
 * sign-up also carries the email address, which a CRM needs for a contact.
 * Nothing else of the webhook leaves your server.
 */
function toolEvent(event, envelope) {
  const data = envelope.data;
  switch (event) {
    case 'user.created':
      // The new account is the target of the event.
      return { type: 'signed_up', user_id: data.target_id, email: data.metadata?.email ?? data.target_name, at: envelope.timestamp };
    case 'user.login':
      // The person who signed in is the actor of the event.
      return { type: 'signed_in', user_id: data.actor_id, method: data.metadata?.method ?? null, at: envelope.timestamp };
    default:
      return null;
  }
}

async function forward(item) {
  const headers = { 'Content-Type': 'application/json' };
  // Many tools put their token in the inbound address. Others want a header.
  if (process.env.FORWARD_TOKEN) headers.Authorization = `Bearer ${process.env.FORWARD_TOKEN}`;
  const answer = await fetch(forwardUrl, { method: 'POST', headers, body: JSON.stringify(item) });
  return answer.status;
}

const app = express();

// express.raw keeps the bytes of the body, which the signature covers.
app.post('/webhooks', express.raw({ type: 'application/json' }), (req, res) => {
  // For 24 hours after a rotation, the second header holds a signature that
  // was made with the secret from before the rotation.
  const deliveryId =
    verify(req.get('X-LumoAuth-Signature'), req.body) ?? verify(req.get('X-LumoAuth-Signature-Previous'), req.body);
  if (!deliveryId) {
    console.log('rejected: no valid signature');
    return res.status(401).json({ error: 'invalid_signature' });
  }
  const event = req.get('X-LumoAuth-Event');
  // A repeat is answered with 200 too, so that LumoAuth stops sending it.
  if (seen.has(deliveryId)) {
    console.log(`${event}: repeat, not forwarded`);
    return res.json({ received: true });
  }
  seen.add(deliveryId);

  // Answer first: LumoAuth waits 5 seconds, then counts the delivery as failed.
  res.json({ received: true });

  const item = toolEvent(event, JSON.parse(req.body.toString('utf8')));
  if (!item) return console.log(`${event}: not forwarded`);
  forward(item)
    .then((status) => console.log(`${event} -> ${item.type} ${item.user_id}: the tool answered ${status}`))
    .catch((error) => console.log(`${event} -> ${item.type} ${item.user_id}: not delivered (${error.message})`));
});

app.listen(port, '127.0.0.1', () => console.log(`listening on http://localhost:${port}/webhooks`));
