// A client for the FAPI 2.0 Advanced profile. It pushes a signed request
// object, authenticates with a key in place of a secret, reads a signed
// authorization response, and gets a token that is bound to a DPoP key.
//
//   node oauth/fapi-2-client/js/fapi.mjs
import { constants, createPrivateKey, createPublicKey, randomUUID, sign, verify } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import http from 'node:http';
import { CLIENT_ASSERTION_TYPE, ClientAssertionSigner, DpopProofSigner, JwksCache, decodeJwt, fetchWithDpop, issuerFor } from '@lumoauth/agent';
import { generateCodeChallenge, generateCodeVerifier, generateState } from '@lumoauth/backend';

const issuer = issuerFor(process.env.LUMOAUTH_URL ?? 'https://app.lumoauth.dev', process.env.LUMOAUTH_ORG_ID);
const redirectUri = process.env.REDIRECT_URI ?? 'http://localhost:3000/callback';
const { CLIENT_ID: clientId, CLIENT_KEY_ID: keyId } = process.env;

// The key of the application signs the client assertions and the request
// object, with PS256. The token is bound to a second key, the DPoP key.
const assertions = ClientAssertionSigner.fromPem(process.env.CLIENT_PRIVATE_KEY, { keyId, algorithm: 'PS256' });
const clientAuth = () => ({ client_id: clientId, client_assertion_type: CLIENT_ASSERTION_TYPE, client_assertion: assertions.create(clientId, issuer) });
const dpop = DpopProofSigner.generate();

// The SDKs have no signer for request objects, so node:crypto signs it.
const pss = { padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 };
const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
function signRequestObject(claims) {
  const input = `${part({ alg: 'PS256', kid: keyId, typ: 'oauth-authz-req+jwt' })}.${part(claims)}`;
  const key = createPrivateKey(process.env.CLIENT_PRIVATE_KEY);
  return `${input}.${sign('sha256', Buffer.from(input), { key, ...pss }).toString('base64url')}`;
}

// The redirect URI of the application. Each request to it answers one
// authorization request.
const callbacks = new EventEmitter();
const server = http.createServer((request, response) => {
  response.end('Done. You can close this tab.');
  callbacks.emit('callback', new URL(request.url, redirectUri).searchParams);
});
server.listen(new URL(redirectUri).port);

const push = (form) => fetch(`${issuer}/oauth/par`, { method: 'POST', body: new URLSearchParams({ ...clientAuth(), ...form }) });

// 1. The request object holds every authorization parameter, signed. It asks
//    for a signed response (response_mode=jwt) and is valid for 5 minutes.
const codeVerifier = generateCodeVerifier();
const state = generateState();
const now = Math.floor(Date.now() / 1000);
const claims = {
  iss: clientId,
  aud: issuer,
  nbf: now,
  exp: now + 300,
  jti: randomUUID(),
  client_id: clientId,
  response_type: 'code',
  response_mode: 'jwt',
  redirect_uri: redirectUri,
  scope: 'openid profile',
  state,
  code_challenge: await generateCodeChallenge(codeVerifier),
  code_challenge_method: 'S256',
};
const requestObject = signRequestObject(claims);

// 2. The server pushes it to the PAR endpoint, with a client assertion.
const pushed = await push({ request: requestObject });
if (pushed.status !== 201) throw new Error(`The pushed request failed: ${await pushed.text()}`);
const { request_uri: requestUri } = await pushed.json();
console.log(`pushed: HTTP ${pushed.status}, a signed request object and a client assertion`);

console.log(`Open this address in a browser and sign in:\n${issuer}/oauth/authorize?${new URLSearchParams({ client_id: clientId, request_uri: requestUri })}\n`);
const [callback] = await once(callbacks, 'callback');

// 3. The response is a JWT that the organization signed. Verify it with the
//    published keys, then check iss, aud and exp before using the code.
const jarm = callback.get('response');
const [header, payload, signature] = jarm.split('.');
const { alg, kid } = JSON.parse(Buffer.from(header, 'base64url'));
const jwk = await new JwksCache().find(issuer, kid);
const options = alg.startsWith('PS') ? { key: createPublicKey({ key: jwk, format: 'jwk' }), ...pss } : createPublicKey({ key: jwk, format: 'jwk' });
const signed = verify('sha256', Buffer.from(`${header}.${payload}`), options, Buffer.from(signature, 'base64url'));
const response = decodeJwt(jarm).claims;
if (!signed || response.iss !== issuer || response.aud !== clientId || response.exp < Date.now() / 1000 || response.state !== state) {
  throw new Error('The authorization response is not valid.');
}
console.log(`signed response: ${alg}, signature valid, iss and aud match, code received`);

// 4. The code goes to the token endpoint with a client assertion and a DPoP
//    proof. The code is valid for 60 seconds.
const tokenResponse = await fetchWithDpop(fetch, `${issuer}/oauth/token`, {
  method: 'POST',
  body: new URLSearchParams({ ...clientAuth(), grant_type: 'authorization_code', code: response.code, redirect_uri: redirectUri, code_verifier: codeVerifier }),
}, dpop);
const tokens = await tokenResponse.json();
if (!tokenResponse.ok) throw new Error(`The token request failed: ${JSON.stringify(tokens)}`);
const bound = decodeJwt(tokens.access_token).claims.cnf?.jkt === dpop.thumbprint;
console.log(`token: ${tokens.token_type}, bound to the DPoP key: ${bound ? 'yes' : 'no'}`);

// 5. The token works with a proof of the same key, here at the UserInfo endpoint.
const userinfo = await fetchWithDpop(fetch, `${issuer}/oauth/userinfo`, { method: 'GET' }, dpop, { accessToken: tokens.access_token });
console.log(`userinfo with a DPoP proof: ${userinfo.status}`);

// 6. A pushed request that leaves out a part of the profile is refused.
const refusal = async (form) => {
  const answer = await push(form);
  return `${answer.status} ${(await answer.json()).error_description}`;
};
const plain = { response_type: 'code', redirect_uri: redirectUri, scope: 'openid', state, code_challenge: await generateCodeChallenge(codeVerifier), code_challenge_method: 'S256' };
console.log(`a request without a request object: ${await refusal(plain)}`);
const unsignedResponse = signRequestObject({ ...claims, jti: randomUUID(), response_mode: undefined });
console.log(`a request object without response_mode=jwt: ${await refusal({ request: unsignedResponse })}`);

server.close();
server.closeAllConnections();
