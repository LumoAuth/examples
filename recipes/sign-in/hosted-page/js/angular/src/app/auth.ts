// Sign-in, the callback, the tokens and sign-out, with @lumoauth/client.
import { AuthModule, LumoAuthSession } from '@lumoauth/client';

// The start script passes these three values from the environment.
// None of them is a secret: a browser app has no client secret and no API key.
declare const LUMOAUTH_URL: string;
declare const LUMOAUTH_ORG_ID: string;
declare const LUMOAUTH_CLIENT_ID: string;

// The hosted page sends the browser back to this address with a code.
export const callbackPath = '/auth/callback';
const redirectUri = window.location.origin + callbackPath;

export const auth = new AuthModule({
  baseUrl: LUMOAUTH_URL,
  orgId: LUMOAUTH_ORG_ID,
  clientId: LUMOAUTH_CLIENT_ID,
});

// The session keeps the tokens in sessionStorage. Its getToken() renews the
// access token first when it is about to expire.
export const session = new LumoAuthSession({ auth, redirectUri });

// Creates the PKCE verifier and sends the browser to the hosted page.
export async function signIn(): Promise<void> {
  const { url, codeVerifier, state } = await session.buildAuthorizationUrl();
  sessionStorage.setItem('pkce', JSON.stringify({ codeVerifier, state }));
  window.location.href = url;
}

// On the callback address: exchanges the code for tokens.
export async function finishSignIn(): Promise<void> {
  const params = new URLSearchParams(window.location.search);
  const saved = JSON.parse(sessionStorage.getItem('pkce') ?? '{}');
  sessionStorage.removeItem('pkce');
  const code = params.get('code');
  if (params.get('error')) throw new Error(params.get('error_description') ?? params.get('error')!);
  // The state must be the value that this browser sent.
  if (!code || !saved.state || params.get('state') !== saved.state) {
    throw new Error('The callback does not belong to a sign-in that this browser started.');
  }
  const tokens = await auth.exchangeCodeForTokens({ code, codeVerifier: saved.codeVerifier, redirectUri });
  await session.adopt(tokens);
}

// Removes the tokens, then ends the session at LumoAuth as well.
export async function signOut(): Promise<void> {
  const { idToken } = session.getTokens();
  await session.clearSession();
  window.location.href = auth.buildEndSessionUrl({
    idTokenHint: idToken ?? undefined,
    postLogoutRedirectUri: window.location.origin + '/',
  });
}
