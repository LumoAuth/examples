// A client that identifies itself with a URL. It serves its own metadata
// document, then signs a person in with that URL as client_id: there is no
// registration step. With CLIENT_PRIVATE_KEY set, the document publishes the
// public key, and the token request carries a client assertion.
//
//   node oauth/client-id-metadata-document/js/cimd-client.mjs
//
// CLIENT_ID is a public https address with a path, for example
// https://client.example.com/oauth/metadata.json, that leads to PORT on this
// machine: through your web server, or through an https tunnel.
import { createHash, randomBytes } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import http from 'node:http';
import { CLIENT_ASSERTION_TYPE, ClientAssertionSigner, issuerFor } from '@lumoauth/agent';

const issuer = issuerFor(process.env.LUMOAUTH_URL ?? 'https://app.lumoauth.dev', process.env.LUMOAUTH_ORG_ID);
const clientId = process.env.CLIENT_ID;
const port = Number(process.env.PORT ?? 8787);
const callbackPort = Number(process.env.CALLBACK_PORT ?? 8788);
const redirectUri = `http://127.0.0.1:${callbackPort}/callback`;
const signer = process.env.CLIENT_PRIVATE_KEY ? ClientAssertionSigner.fromPem(process.env.CLIENT_PRIVATE_KEY, { keyId: 'cimd-1' }) : null;

// 1. The metadata document. Its client_id is the address that it is served
//    at, byte for byte. The redirect URI names the port of the callback.
//    Without the port, Chrome and Edge block the redirect after the consent.
const metadata = {
  client_id: clientId,
  client_name: 'Northwind Notes for desktop',
  client_uri: new URL(clientId).origin,
  redirect_uris: [redirectUri],
  grant_types: ['authorization_code', 'refresh_token'],
  response_types: ['code'],
  scope: 'openid profile email',
  ...(signer ? { token_endpoint_auth_method: 'private_key_jwt', jwks: signer.jwks } : { token_endpoint_auth_method: 'none' }),
};
const documentServer = http.createServer((request, response) => {
  if (request.method !== 'GET' || request.url !== new URL(clientId).pathname) return response.writeHead(404).end();
  // LumoAuth keeps a valid document for 60 seconds to one hour.
  response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=60' });
  response.end(JSON.stringify(metadata));
});
documentServer.listen(port);
console.log(`document: ${clientId} (${metadata.token_endpoint_auth_method})`);

// 2. The discovery document says whether the organization accepts such clients.
const server = await (await fetch(`${issuer}/.well-known/openid-configuration`)).json();
if (server.client_id_metadata_document_supported !== true) throw new Error('This organization accepts no client ID metadata documents.');

// 3. The authorization code flow with PKCE, with the URL as client_id.
//    LumoAuth fetches the document now, and the consent screen names its host.
const b64url = (bytes) => bytes.toString('base64url');
const verifier = b64url(randomBytes(32));
const state = b64url(randomBytes(16));
const authorize = `${server.authorization_endpoint}?${new URLSearchParams({
  response_type: 'code',
  client_id: clientId,
  redirect_uri: redirectUri,
  scope: metadata.scope,
  state,
  code_challenge: b64url(createHash('sha256').update(verifier).digest()),
  code_challenge_method: 'S256',
})}`;
const callbacks = new EventEmitter();
const callbackServer = http.createServer((request, response) => {
  response.end('Done. You can close this tab.');
  callbacks.emit('callback', new URL(request.url, redirectUri).searchParams);
});
callbackServer.listen(callbackPort, '127.0.0.1');
console.log(`Open this address in a browser and sign in:\n${authorize}\n`);
const [callback] = await once(callbacks, 'callback');
if (callback.get('state') !== state || !callback.get('code')) throw new Error(`Sign-in failed: ${callback.get('error_description') ?? callback.get('error')}`);

// 4. The token request: PKCE, and a client assertion when the document has a
//    key. No client secret exists for such a client.
const response = await fetch(server.token_endpoint, {
  method: 'POST',
  body: new URLSearchParams({
    grant_type: 'authorization_code',
    code: callback.get('code'),
    redirect_uri: redirectUri,
    client_id: clientId,
    code_verifier: verifier,
    ...(signer ? { client_assertion_type: CLIENT_ASSERTION_TYPE, client_assertion: signer.create(clientId, issuer) } : {}),
  }),
});
const tokens = await response.json();
// error_description names the reason, for example "(client_id_mismatch)".
if (!response.ok) throw new Error(`The token request failed: ${tokens.error_description ?? tokens.error}`);
console.log(`signed in: scope ${tokens.scope}, refresh token: ${tokens.refresh_token ? 'yes' : 'no'}`);

const me = await (await fetch(server.userinfo_endpoint, { headers: { Authorization: `Bearer ${tokens.access_token}` } })).json();
console.log(`userinfo: ${me.email}`);
documentServer.close();
callbackServer.close();
callbackServer.closeAllConnections();
