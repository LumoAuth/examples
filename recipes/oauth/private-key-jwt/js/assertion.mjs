// An application asks for a token with a signed assertion in place of its
// client secret. Then it shows assertions that LumoAuth refuses.
//
//   node oauth/private-key-jwt/js/assertion.mjs
import { CLIENT_ASSERTION_TYPE, ClientAssertionSigner, issuerFor } from '@lumoauth/agent';

const issuer = issuerFor(process.env.LUMOAUTH_URL ?? 'https://app.lumoauth.dev', process.env.LUMOAUTH_ORG_ID);
const clientId = process.env.CLIENT_ID;

// The signer holds the private key. The key ID tells LumoAuth which of the
// registered public keys verifies the signature.
const signer = ClientAssertionSigner.fromPem(process.env.CLIENT_PRIVATE_KEY, { keyId: process.env.CLIENT_KEY_ID });
console.log(`key: ${signer.algorithm}, kid ${signer.keyId}`);

// The client credentials grant, with the assertion in place of the secret.
// The JS packages have this call for agents only, so it is a plain POST.
const tokenRequest = (assertion) =>
  fetch(`${issuer}/oauth/token`, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: clientId,
      client_assertion_type: CLIENT_ASSERTION_TYPE,
      client_assertion: assertion,
      scope: 'payroll:read',
    }),
  });
const status = async (response) => `${response.status}${response.ok ? '' : ` ${(await response.json()).error}`}`;

// 1. A new assertion for each request: iss and sub are the client ID, aud is
//    the issuer, and it is valid for 60 seconds.
const assertion = signer.create(clientId, issuer);
const first = await tokenRequest(assertion);
const token = await first.json();
console.log(`token: ${token.token_type}, scope ${token.scope}, no secret sent`);

// 2. An assertion works once. A copy of it is refused.
console.log(`the same assertion again: ${await status(await tokenRequest(assertion))}`);

// 3. The audience is the issuer alone. An assertion for the address of the
//    token endpoint is refused, so it cannot be replayed at another server.
console.log(`an assertion for the token endpoint: ${await status(await tokenRequest(signer.create(clientId, `${issuer}/oauth/token`)))}`);

// 4. A key that is not registered for the application is refused.
const other = ClientAssertionSigner.generate('RS256', process.env.CLIENT_KEY_ID);
console.log(`an assertion signed with another key: ${await status(await tokenRequest(other.create(clientId, issuer)))}`);
