// Your service learns from a webhook that an agent was stopped.
//
//   node agents/kill-switch/js/webhook.mjs
import { createHmac, timingSafeEqual } from 'node:crypto';
import express from 'express';

// The signing secret of the webhook. LumoAuth shows it once, when you create
// the webhook, and `lumo tunnel` prints a new signing secret each time it
// opens. Leave the variable unset only when testing with an older CLI that
// forwards unsigned events.
const secret = process.env.WEBHOOK_SECRET;
if (!secret) console.warn('WEBHOOK_SECRET is not set: this handler accepts unsigned events.');

// X-LumoAuth-Signature: kid=v1,t=<time>,id=<delivery ID>,v1=<HMAC>
// The HMAC covers "<t>.<id>.<raw body>".
function signed(rawBody, header) {
  const parts = Object.fromEntries(header.split(',').map((field) => field.split(/=(.*)/s).slice(0, 2)));
  const expected = createHmac('sha256', secret).update(`${parts.t}.${parts.id}.${rawBody}`).digest();
  const given = Buffer.from(parts.v1 ?? '', 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

const app = express();

// express.raw keeps the bytes of the body, which the signature covers.
app.post('/webhooks/lumoauth', express.raw({ type: 'application/json' }), (req, res) => {
  if (secret && !signed(req.body, req.get('X-LumoAuth-Signature') ?? '')) {
    return res.status(401).end();
  }
  const { event, data } = JSON.parse(req.body);
  const status = data.metadata?.status;

  // A suspension arrives as agent.updated with the new status. agent.revoked
  // arrives when an agent is revoked for good or deleted.
  if (event === 'agent.revoked' || (event === 'agent.updated' && status !== 'active')) {
    console.log(`${event}: agent ${data.target_id} is ${status}. Drop its sessions and cached tokens here.`);
  } else {
    console.log(`${event}: nothing to do`);
  }
  res.status(204).end();
});

const port = Number(process.env.PORT ?? 3000);
app.listen(port, () => console.log(`Waiting for webhooks on http://localhost:${port}/webhooks/lumoauth`));
