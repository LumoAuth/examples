// Sign a person in with an email and a password that your own form collected.
// This program stands for an app that is not a browser page: a native app, a
// command-line tool, or a backend that keeps the cookies itself.
//
//   node sign-in/form-in-your-app/js/sign-in.mjs
import { AuthModule } from '@lumoauth/client';

const redirectUri = process.env.REDIRECT_URI ?? 'http://localhost:3000/auth/callback';

// A browser keeps the session cookie by itself. This program keeps it here,
// and it reads each redirect instead of following it.
const cookies = new Map();
async function fetchWithCookies(url, init = {}) {
  const headers = new Headers(init.headers);
  if (cookies.size > 0) headers.set('Cookie', [...cookies].map(([name, value]) => `${name}=${value}`).join('; '));
  const response = await fetch(url, { ...init, headers, redirect: 'manual' });
  for (const line of response.headers.getSetCookie()) {
    const pair = line.split(';')[0];
    cookies.set(pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1));
  }
  return response;
}

const auth = new AuthModule({
  baseUrl: process.env.LUMOAUTH_URL,
  orgId: process.env.LUMOAUTH_ORG_ID,
  clientId: process.env.LUMOAUTH_CLIENT_ID,
  fetch: fetchWithCookies,
});

// 1. Send what the form collected. The answer is a status and a session
//    cookie, never a token.
const login = await auth.loginWithPassword({
  email: process.env.USER_EMAIL,
  password: process.env.USER_PASSWORD,
});
console.log(`login: ${login.status}`);
if (login.status !== 'complete') process.exit(1);

// 2. Start the normal sign-in with PKCE. The session exists, so LumoAuth
//    answers with the code and shows no sign-in page.
const { url, codeVerifier, state } = await auth.buildAuthorizationUrl({ redirectUri });
const answer = await fetchWithCookies(url);
const callback = new URL(answer.headers.get('location') ?? 'about:blank');
const code = callback.searchParams.get('code');
if (!code || callback.searchParams.get('state') !== state) {
  // The first sign-in of a person to an application shows the consent page.
  console.error('authorize: no code. LumoAuth shows a page that needs a browser, for example the consent page.');
  process.exit(1);
}
console.log('authorize: code received, no sign-in page');

// 3. Exchange the code for tokens, as the callback page of a browser app does.
const tokens = await auth.exchangeCodeForTokens({ code, codeVerifier, redirectUri });
const profile = await auth.getUserInfo(tokens.access_token);
console.log(`signed in as ${profile.email}`);
