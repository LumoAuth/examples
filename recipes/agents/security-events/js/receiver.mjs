// A receiver for security events from LumoAuth, with Express.
//
//   node agents/security-events/js/receiver.mjs
import { timingSafeEqual } from 'node:crypto';
import express from 'express';
import { createRemoteJWKSet, jwtVerify } from 'jose';

const SESSION_REVOKED = 'https://schemas.openid.net/secevent/caep/event-type/session-revoked';
const VERIFICATION = 'https://schemas.openid.net/secevent/ssf/event-type/verification';

// LumoAuth signs each event with the signing key of your organization.
const issuer = `${process.env.LUMOAUTH_URL ?? 'https://app.lumoauth.dev'}/orgs/${process.env.LUMOAUTH_ORG_ID}/api/v1`;
const keys = createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`));
const expectedAuthorization = Buffer.from(`Bearer ${process.env.SSF_BEARER_TOKEN}`);

// What this service keeps for each caller. The key is the `sub` of the
// caller's access token: agent_<agent ID> for an agent.
const sessions = new Map();
// The IDs of the events that arrived. LumoAuth sends an event again with the same `jti`.
const seen = new Set();

const app = express();

app.post('/security-events', express.text({ type: 'application/secevent+jwt' }), async (req, res) => {
  const authorization = Buffer.from(req.get('Authorization') ?? '');
  if (authorization.length !== expectedAuthorization.length || !timingSafeEqual(authorization, expectedAuthorization)) {
    return res.status(401).end();
  }

  let event;
  try {
    // The `typ` check refuses an access token that somebody sends as an event.
    ({ payload: event } = await jwtVerify(req.body, keys, {
      issuer,
      audience: process.env.SSF_AUDIENCE,
      typ: 'secevent+jwt',
    }));
  } catch (error) {
    return res.status(400).json({ err: 'invalid_request', description: error.message });
  }

  if (!seen.has(event.jti)) {
    seen.add(event.jti);
    for (const [type, details] of Object.entries(event.events)) {
      if (type === SESSION_REVOKED) {
        // For an agent, sub_id is { format: "iss_sub", iss, sub }.
        const subject = event.sub_id.sub ?? event.sub_id.id;
        sessions.delete(subject);
        console.log(`session-revoked: dropped everything for ${subject}`);
      } else if (type === VERIFICATION) {
        console.log(`verification: state ${details.state}`);
      }
    }
  }

  // 202 says that the event is stored. LumoAuth sends it again after any other answer.
  res.status(202).end();
});

const port = Number(process.env.PORT ?? 3000);
app.listen(port, () => console.log(`Waiting for security events on http://localhost:${port}/security-events`));
