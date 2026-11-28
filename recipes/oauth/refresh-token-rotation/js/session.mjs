// Sign in once, then watch the refresh token rotate: one refresh for two
// tabs, an old refresh token that is refused, and a session that ends.
//
//   node oauth/refresh-token-rotation/js/session.mjs
//
// The session class of @lumoauth/client is what a browser app uses. This
// program runs it in Node.js. Its two sessions stand for two tabs.
import http from 'node:http';
import { AuthModule, LumoAuthSession, memoryStorageAdapter } from '@lumoauth/client';

const redirectUri = process.env.REDIRECT_URI ?? 'http://localhost:3000/callback';

// Count the requests to the token endpoint, to see which tab refreshes.
let tokenRequests = 0;
const countingFetch = (url, init) => {
  if (String(url).endsWith('/oauth/token')) tokenRequests++;
  return fetch(url, init);
};
const auth = new AuthModule({
  baseUrl: process.env.LUMOAUTH_URL ?? 'https://app.lumoauth.dev',
  orgId: process.env.LUMOAUTH_ORG_ID,
  clientId: process.env.CLIENT_ID,
  fetch: countingFetch,
});

// Two tabs of one browser share the storage. In a browser, pass
// localStorageAdapter() here; the tabs then also share a Web Lock.
const storage = memoryStorageAdapter();
const tabA = new LumoAuthSession({ auth, redirectUri, storage });
const tabB = new LumoAuthSession({ auth, redirectUri, storage });

// 1. Sign in with the authorization code flow, as the app does at its callback.
const { url, codeVerifier, state } = await tabA.buildAuthorizationUrl();
console.log(`Open this address in a browser and sign in:\n${url}\n`);
const code = await new Promise((resolve, reject) => {
  const server = http.createServer((request, response) => {
    const query = new URL(request.url, redirectUri).searchParams;
    response.end('Signed in. You can close this tab.');
    server.close();
    query.get('state') === state && query.get('code') ? resolve(query.get('code')) : reject(new Error(`Unexpected callback: ${request.url}`));
  });
  server.listen(new URL(redirectUri).port);
});
const tokens = await auth.exchangeCodeForTokens({ code, codeVerifier, redirectUri });
console.log(`signed in: the access token is valid for ${tokens.expires_in} s`);

// A real session refreshes when the access token has less than 30 seconds
// left. To see that now, tell the session that the token ends in 20 seconds.
const almostExpired = (from) => tabA.adopt({ access_token: from.accessToken ?? from.access_token, refresh_token: from.refreshToken ?? from.refresh_token, expires_in: 20 });
const settle = () => new Promise((resolve) => setTimeout(resolve, 100)); // lets the tabs exchange their messages
await almostExpired(tokens);
await settle();

// 2. Both tabs need a token at the same moment. One tab asks the server,
//    and the other tab takes the result.
tokenRequests = 0;
const [fromA, fromB] = await Promise.all([tabA.getToken(), tabB.getToken()]);
console.log(`two tabs refreshed: ${tokenRequests} request to the token endpoint, same token in both: ${fromA === fromB ? 'yes' : 'no'}`);

// 3. The refresh returned a new refresh token. The old one does not work again.
const current = tabA.getTokens();
console.log(`refresh token changed: ${current.refreshToken !== tokens.refresh_token ? 'yes' : 'no'}`);
try {
  await auth.refreshToken(tokens.refresh_token);
  console.log('old refresh token -> accepted');
} catch (error) {
  console.log(`old refresh token -> refused (${error.code})`);
}

// 4. LumoAuth took the second use of the old token as a sign of theft and
//    ended the whole sign-in. The next refresh of the app fails, the session
//    ends, and the app sends the person to sign-in.
tabB.subscribe(() => {
  const { isSignedIn, error } = tabB.getSnapshot();
  if (!isSignedIn) console.log(`tab B: signed out (${error ?? 'the other tab signed out'}), go to sign-in`);
});
await almostExpired(current);
await settle();
console.log(`next refresh in tab A -> ${(await tabA.getToken()) ? 'a new token' : `signed out (${tabA.getSnapshot().error})`}`);
await settle();

tabA.dispose();
tabB.dispose();
