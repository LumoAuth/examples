// Receive webhooks from LumoAuth in Express: verify the signature, answer at
// once, and ignore a repeat.
//
//   node operations/receive-webhooks/js/receiver.mjs
import { createHmac, timingSafeEqual } from 'node:crypto';
import express from 'express';

const secret = process.env.LUMOAUTH_WEBHOOK_SECRET;
// `lumo tunnel` prints a new signing secret each time it opens. Set
// ALLOW_UNSIGNED=1 only with an older CLI that forwards unsigned events, never
// on a deployed receiver.
const allowUnsigned = process.env.ALLOW_UNSIGNED === '1';
const port = Number(process.env.PORT ?? 3000);

if (!secret && !allowUnsigned) {
  console.error('Set LUMOAUTH_WEBHOOK_SECRET, or ALLOW_UNSIGNED=1 for lumo tunnel.');
  process.exit(1);
}

// The clocks of two servers differ a little. Five minutes is a common limit.
const MAX_AGE_SECONDS = 300;

// The delivery IDs that were handled. A real app keeps them in a store that
// all its instances share, and removes them after a few days.
const seen = new Set();

/** Checks one signature header. Returns the delivery ID, or null. */
function verify(header, rawBody) {
  if (!header || !secret) return null;
  // The header is "kid=...,t=<unix time>,id=<delivery ID>,v1=<hex HMAC>".
  const fields = Object.fromEntries(
    header.split(',').map((field) => {
      const at = field.indexOf('=');
      return [field.slice(0, at), field.slice(at + 1)];
    }),
  );
  if (!fields.t || !fields.id || !fields.v1) return null;
  if (Math.abs(Date.now() / 1000 - Number(fields.t)) > MAX_AGE_SECONDS) return null;

  // LumoAuth signs the time, the delivery ID and the body exactly as it was sent.
  const expected = createHmac('sha256', secret).update(`${fields.t}.${fields.id}.`).update(rawBody).digest();
  const given = Buffer.from(fields.v1, 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected) ? fields.id : null;
}

const app = express();

// express.raw keeps the bytes of the body. A signature over parsed JSON
// that was written out again would not match.
app.post('/webhooks', express.raw({ type: 'application/json' }), (req, res) => {
  let deliveryId;
  if (req.get('X-LumoAuth-Signature')) {
    // For 24 hours after a rotation, the second header holds a signature
    // that was made with the secret from before the rotation.
    deliveryId =
      verify(req.get('X-LumoAuth-Signature'), req.body) ??
      verify(req.get('X-LumoAuth-Signature-Previous'), req.body);
    if (!deliveryId) {
      console.log('rejected: the signature does not match');
      return res.status(401).json({ error: 'invalid_signature' });
    }
  } else if (allowUnsigned) {
    deliveryId = req.get('X-LumoAuth-Delivery');
  } else {
    console.log('rejected: no signature');
    return res.status(401).json({ error: 'missing_signature' });
  }

  const event = req.get('X-LumoAuth-Event');
  if (seen.has(deliveryId)) {
    // A repeat is answered with 200 too, so that LumoAuth stops sending it.
    console.log(`${event} ${deliveryId} repeat, ignored`);
    return res.json({ received: true });
  }
  seen.add(deliveryId);

  // Answer first: LumoAuth waits 5 seconds, then counts the delivery as failed.
  res.json({ received: true });
  console.log(`${event} ${deliveryId} accepted`);

  setImmediate(() => handle(event, JSON.parse(req.body.toString('utf8'))));
});

/** The work of your app. It runs after the answer. */
function handle(event, body) {
  // A delivery from LumoAuth wraps the event: { event, timestamp, tenant, data }.
  // The tunnel sends the inner object only.
  const data = body.data ?? body;
  if (event === 'user.created') console.log(`  new user: ${data.target_id}`);
}

app.listen(port, '127.0.0.1', () => console.log(`listening on http://localhost:${port}/webhooks`));
