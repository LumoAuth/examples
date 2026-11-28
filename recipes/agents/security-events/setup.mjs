// Creates a stream that pushes security events to your receiver, and asks
// LumoAuth to send one verification event. Start the receiver first.
//
//   node agents/security-events/setup.mjs
//
// It reads RECEIVER_URL, SSF_AUDIENCE and SSF_BEARER_TOKEN, the same values
// that the receiver reads. The API key needs the scopes admin:webhooks:read
// and admin:webhooks:write.
import { call } from '../../_lib/admin.mjs';

const { RECEIVER_URL, SSF_AUDIENCE, SSF_BEARER_TOKEN } = process.env;
if (!RECEIVER_URL || !SSF_AUDIENCE || !SSF_BEARER_TOKEN) {
  console.error('Set RECEIVER_URL, SSF_AUDIENCE and SSF_BEARER_TOKEN first.');
  process.exit(1);
}

// LumoAuth never returns the bearer token of a stream. A second run therefore
// replaces the stream for this address.
const { streams } = await call('GET', '/ssf/stream');
for (const old of streams.filter((s) => s.delivery.endpoint_url === RECEIVER_URL)) {
  await call('DELETE', `/ssf/stream?stream_id=${old.stream_id}`);
}

const stream = await call('POST', '/ssf/stream', {
  delivery: {
    method: 'urn:ietf:rfc:8935',
    endpoint_url: RECEIVER_URL,
    // LumoAuth sends this value as "Authorization: Bearer …" with each event.
    authorization_token: SSF_BEARER_TOKEN,
  },
  // The `aud` claim of every event on this stream.
  audience: SSF_AUDIENCE,
  events_requested: ['https://schemas.openid.net/secevent/caep/event-type/session-revoked'],
});
console.log(`Stream ${stream.stream_id} sends ${stream.events_delivered.length} event type to ${RECEIVER_URL}`);

await call('POST', '/ssf/verify', { stream_id: stream.stream_id, state: 'hello-from-setup' });
console.log('Asked for a verification event. The receiver logs it within seconds.');
