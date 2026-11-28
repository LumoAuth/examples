// Push the authorization request from the server, then send the browser to
// LumoAuth with a reference to it. The address bar shows no scope and no
// redirect URI.
//
//   node oauth/pushed-authorization-requests/js/par.mjs
import { EventEmitter, once } from 'node:events';
import http from 'node:http';
import { AuthModule, generateCodeChallenge, generateCodeVerifier, generateState } from '@lumoauth/backend';

const baseUrl = process.env.LUMOAUTH_URL ?? 'https://app.lumoauth.dev';
const oauth = `${baseUrl}/orgs/${process.env.LUMOAUTH_ORG_ID}/api/v1/oauth`;
const redirectUri = process.env.REDIRECT_URI ?? 'http://localhost:3000/callback';
const { CLIENT_ID: clientId, CLIENT_SECRET: clientSecret } = process.env;

// The redirect URI of the application. Each request to it answers one
// authorization request.
const callbacks = new EventEmitter();
const server = http.createServer((request, response) => {
  response.end('Done. You can close this tab.');
  callbacks.emit('callback', new URL(request.url, redirectUri).searchParams);
});
server.listen(new URL(redirectUri).port);

// The authorization request. Without PAR, all of it would be in the address bar.
const codeVerifier = generateCodeVerifier();
const state = generateState();
const parameters = {
  response_type: 'code',
  client_id: clientId,
  redirect_uri: redirectUri,
  scope: 'openid profile',
  state,
  code_challenge: await generateCodeChallenge(codeVerifier),
  code_challenge_method: 'S256',
};

// 1. The server posts the request to the PAR endpoint, with the client secret.
//    No SDK has a call for this endpoint, so it is a plain POST.
const pushed = await fetch(`${oauth}/par`, {
  method: 'POST',
  headers: { Authorization: `Basic ${btoa(`${clientId}:${clientSecret}`)}` },
  body: new URLSearchParams(parameters),
});
if (pushed.status !== 201) throw new Error(`The pushed request failed: ${await pushed.text()}`);
const { request_uri: requestUri, expires_in: expiresIn } = await pushed.json();
console.log(`pushed: HTTP ${pushed.status}, the reference is valid for ${expiresIn} s`);

// 2. The browser carries the client ID and the reference, nothing else.
const url = `${oauth}/authorize?${new URLSearchParams({ client_id: clientId, request_uri: requestUri })}`;
console.log(`Open this address in a browser and sign in:\n${url}\n`);
console.log(`the address holds: ${[...new URL(url).searchParams.keys()].join(', ')}`);

// 3. The rest is the authorization code flow.
const [callback] = await once(callbacks, 'callback');
if (callback.get('state') !== state) throw new Error('The state does not match.');
const auth = new AuthModule({ baseUrl, orgId: process.env.LUMOAUTH_ORG_ID, clientId });
const tokens = await auth.exchangeCodeForTokens({ code: callback.get('code'), codeVerifier, redirectUri, clientSecret });
console.log(`signed in: scope ${tokens.scope}`);

// 4. The reference works once: LumoAuth answers the same address with an error page.
const again = await fetch(url, { redirect: 'manual' });
console.log(`the same address again: HTTP ${again.status}`);

// 5. The application requires PAR, so a request with the parameters in the
//    address is refused. LumoAuth sends the error to the redirect URI.
console.log(`Open this address in the same browser:\n${oauth}/authorize?${new URLSearchParams(parameters)}\n`);
const [refusal] = await once(callbacks, 'callback');
console.log(`a request without PAR: ${refusal.get('error')}`);
server.close();
server.closeAllConnections();
