// Starts the Ledger API, gets a token that is bound to a key, and calls the
// API with it. Then it plays a thief: a copied request and a stolen token.
//
//   node oauth/dpop/js/client.mjs
import { DpopProofSigner, decodeJwt, fetchWithDpop, issuerFor } from '@lumoauth/agent';
import { api } from './api.mjs';

const port = process.env.PORT ?? 4000;
api.listen(port);
const ledger = `http://localhost:${port}/balance`;
const issuer = issuerFor(process.env.LUMOAUTH_URL ?? 'https://app.lumoauth.dev', process.env.LUMOAUTH_ORG_ID);

// 1. The client makes a key pair. The private key never leaves the client.
const signer = DpopProofSigner.generate();

// 2. The token request carries a proof. fetchWithDpop adds it, and answers
//    a use_dpop_nonce once if the organization asks for nonces. It sends no
//    Authorization header of its own caller, so the secret is in the body.
const response = await fetchWithDpop(fetch, `${issuer}/oauth/token`, {
  method: 'POST',
  body: new URLSearchParams({
    grant_type: 'client_credentials',
    client_id: process.env.CLIENT_ID,
    client_secret: process.env.CLIENT_SECRET,
    scope: 'ledger:read',
    resource: 'https://ledger.example.com',
  }),
}, signer);
if (!response.ok) throw new Error(await response.text());
const { access_token: token, token_type: tokenType } = await response.json();
// The token names the key by its thumbprint, in the claim cnf.jkt.
const bound = decodeJwt(token).claims.cnf?.jkt === signer.thumbprint;
console.log(`token: ${tokenType}, bound to this key: ${bound ? 'yes' : 'no'}`);

// 3. Each call carries a new proof with the hash of the token. The API asks
//    for a nonce first, and fetchWithDpop sends the request again with it.
let requests = 0;
const counting = (url, init) => {
  requests++;
  return fetch(url, init);
};
const balance = await fetchWithDpop(counting, ledger, { method: 'GET' }, signer, { accessToken: token });
console.log(`API: ${balance.status} after ${requests} requests, the first one got use_dpop_nonce`);

// 4. A proof works once: whoever copies the request cannot send it again.
const copied = { Authorization: `DPoP ${token}`, DPoP: signer.createProof({ method: 'GET', url: ledger, accessToken: token }) };
const first = await fetch(ledger, { headers: copied });
const again = await fetch(ledger, { headers: copied });
console.log(`the same request twice: ${first.status}, then ${again.status} ${(await again.json()).error}`);

// 5. A stolen token is of no use without the private key.
const thief = DpopProofSigner.generate();
const proof = thief.createProof({ method: 'GET', url: ledger, accessToken: token, nonce: signer.getNonce(ledger) });
const stolen = await fetch(ledger, { headers: { Authorization: `DPoP ${token}`, DPoP: proof } });
console.log(`the token with a proof of another key: ${stolen.status} ${(await stolen.json()).error}`);
const bearer = await fetch(ledger, { headers: { Authorization: `Bearer ${token}` } });
console.log(`the token without a proof: ${bearer.status} ${(await bearer.json()).error}`);

api.close();
