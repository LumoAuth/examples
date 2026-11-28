// The entry service exchanges the token of a request for a transaction
// token. An internal service verifies the transaction token.
//
//   node delegation/transaction-tokens/js/txn.mjs
import { createRemoteJWKSet, jwtVerify } from 'jose';

const issuer = `${process.env.LUMOAUTH_URL ?? 'https://app.lumoauth.dev'}/orgs/${process.env.LUMOAUTH_ORG_ID}/api/v1`;

// 1. The entry service. It received USER_ACCESS_TOKEN with a request, and
//    signs in with its own client ID and secret.
async function transactionToken(azd) {
  const answer = await fetch(`${issuer}/oauth/token`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${process.env.GATEWAY_CLIENT_ID}:${process.env.GATEWAY_CLIENT_SECRET}`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
      subject_token: process.env.USER_ACCESS_TOKEN,
      subject_token_type: 'urn:ietf:params:oauth:token-type:access_token',
      requested_token_type: 'urn:ietf:params:oauth:token-type:txn_token',
      purpose: 'schedule-meeting',
      // The context can only be narrower than the scope of the incoming token.
      azd: JSON.stringify(azd),
    }),
  });
  return { status: answer.status, body: await answer.json() };
}

const { status, body } = await transactionToken({ scope: 'calendar:read' });
if (status !== 200) throw new Error(`LumoAuth answered ${status}: ${body.error_description ?? body.error}`);
console.log(`transaction token: ${body.issued_token_type.split(':').pop()}, expires in ${body.expires_in} seconds`);

// 2. An internal service. It accepts only a transaction token of this
//    organization: the right type, issuer and audience, and not expired.
const keys = createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`));
const { payload } = await jwtVerify(body.access_token, keys, {
  issuer,
  audience: `${issuer}/txn`,
  typ: 'txn_token+jwt',
});
console.log(`verified: transaction ${payload.txn}, purpose ${payload.purp}`);
console.log(`for ${payload.sub}, scope ${payload.azd.scope}, requested by ${payload.req_ctx.req_wl}`);

// A context that is wider than the incoming token is refused.
const wider = await transactionToken({ scope: 'calendar:read admin:everything' });
console.log(`wider scope: ${wider.status} ${wider.body.error}`);
