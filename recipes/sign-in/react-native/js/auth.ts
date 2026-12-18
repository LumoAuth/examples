// Sign-in for a React Native app (Expo). The system browser shows the hosted
// sign-in page, the redirect returns to the app through its own scheme, and
// the tokens are kept in the secure storage of the device.
import { getRandomValues } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import * as WebBrowser from 'expo-web-browser';
import { AuthModule, EMPTY_TOKENS, LumoAuthSession, type StoredTokens, type TokenStorage } from '@lumoauth/client';

// The SDK makes the PKCE verifier and the state with crypto.getRandomValues.
// React Native has no such function, so expo-crypto provides it.
if (!globalThis.crypto?.getRandomValues) {
  Object.assign(globalThis, { crypto: { ...globalThis.crypto, getRandomValues } });
}

// The scheme of app.json. Register this exact address as a redirect URI of
// the application.
const redirectUri = 'com.acme.notes://auth/callback';

export const auth = new AuthModule({
  baseUrl: process.env.EXPO_PUBLIC_LUMOAUTH_DOMAIN,
  orgId: process.env.EXPO_PUBLIC_LUMOAUTH_ORG_ID,
  clientId: process.env.EXPO_PUBLIC_LUMOAUTH_CLIENT_ID!,
});

// A token store of the SDK, backed by the Keychain on iOS and the Keystore
// on Android. It survives a restart of the app.
const secureStorage: TokenStorage = {
  name: 'expo-secure-store',
  async get() {
    const saved = await SecureStore.getItemAsync('lumoauth_tokens');
    return saved ? (JSON.parse(saved) as StoredTokens) : EMPTY_TOKENS;
  },
  async set(tokens) {
    await SecureStore.setItemAsync('lumoauth_tokens', JSON.stringify(tokens));
  },
  async clear() {
    await SecureStore.deleteItemAsync('lumoauth_tokens');
  },
};

// The session of the SDK keeps the tokens in that store and renews the access
// token with the refresh token before it expires. An app has one window, so
// there are no tabs to keep in step.
export const session = new LumoAuthSession({ auth, storage: secureStorage, redirectUri, crossTab: false });

export async function signIn(): Promise<void> {
  // 1. The address of the hosted sign-in page, with a new PKCE verifier.
  const { url, codeVerifier, state } = await auth.buildAuthorizationUrl({ redirectUri });

  // 2. The system browser opens it. The app never shows a sign-in form, and
  //    the call returns when the browser opens the redirect URI.
  const result = await WebBrowser.openAuthSessionAsync(url, redirectUri);
  if (result.type !== 'success') return; // The person closed the browser.

  // Another app can open the same scheme. Only an answer with the state of
  // this sign-in counts.
  const params = new URL(result.url).searchParams;
  if (params.get('state') !== state) throw new Error('The sign-in did not come back from this app.');
  // access_denied: the person declined on the consent screen.
  const error = params.get('error');
  if (error) throw new Error(`The sign-in ended with ${error}.`);
  const code = params.get('code');
  if (!code) throw new Error('The answer has no code.');

  // 3. Only this app holds the verifier, so only it can redeem the code.
  const tokens = await auth.exchangeCodeForTokens({ code, codeVerifier, redirectUri });
  await session.adopt(tokens);
}

export async function signOut(): Promise<void> {
  const { refreshToken } = session.getTokens();
  try {
    // Revoking the refresh token also revokes the access tokens issued with it.
    if (refreshToken) await auth.revokeToken(refreshToken, undefined, { tokenTypeHint: 'refresh_token' });
  } finally {
    // Clear the store even when the revocation fails, for example offline.
    await session.clearSession();
  }
}
