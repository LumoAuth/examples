// The Ledger API. It accepts only tokens that are bound to a key: each
// request carries a new DPoP proof, signed with the key of the token.
import { randomBytes } from 'node:crypto';
import http from 'node:http';
import { AccessTokenError, createAccessTokenVerifier, decodeJwt, issuerFor } from '@lumoauth/agent';

const verifier = createAccessTokenVerifier({
  issuer: issuerFor(process.env.LUMOAUTH_URL ?? 'https://app.lumoauth.dev', process.env.LUMOAUTH_ORG_ID),
  resource: 'https://ledger.example.com',
  // A valid token that is not bound to a key is refused too.
  requireDpop: true,
});

// The API hands out a nonce, so that a proof made in advance is of no use.
// A real API changes the value every few minutes.
const nonce = randomBytes(16).toString('base64url');

function refuse(response, error, description) {
  const headers = { 'Content-Type': 'application/json', 'WWW-Authenticate': `DPoP error="${error}"` };
  if (error === 'use_dpop_nonce') headers['DPoP-Nonce'] = nonce;
  response.writeHead(401, headers).end(JSON.stringify({ error, error_description: description }));
}

export const api = http.createServer(async (request, response) => {
  // A proof without the current nonce gets the nonce, and the client tries again.
  const proof = request.headers.dpop;
  let sentNonce;
  try {
    sentNonce = proof ? decodeJwt(proof).claims.nonce : undefined;
  } catch {}
  if (proof && sentNonce !== nonce) return refuse(response, 'use_dpop_nonce', 'Send a new proof with this nonce.');

  try {
    // The verifier checks the token, the proof, the binding of the token to
    // the key of the proof, and that the proof was not used before.
    const url = `http://${request.headers.host}${request.url}`;
    const claims = await verifier.verifyRequest({ method: request.method, url, headers: request.headers, nonce });
    response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ balance: 1250, client: claims.client_id }));
  } catch (error) {
    if (!(error instanceof AccessTokenError)) throw error;
    refuse(response, error.code, error.message);
  }
});
