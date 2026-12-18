import { getRandomValues } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import * as WebBrowser from 'expo-web-browser';
import {
  AuthModule,
  EMPTY_TOKENS,
  LumoAuth,
  LumoAuthSession,
  type StoredTokens,
  type TokenStorage,
  type UserInfo,
} from '@lumoauth/client';

// The SDK creates the PKCE verifier and state with crypto.getRandomValues.
// React Native does not provide that function globally, so expo-crypto supplies it.
if (!globalThis.crypto?.getRandomValues) {
  Object.assign(globalThis, { crypto: { ...globalThis.crypto, getRandomValues } });
}

WebBrowser.maybeCompleteAuthSession();

const STORAGE_KEY = 'lumoauth_tokens';

export const DOMAIN = process.env.EXPO_PUBLIC_LUMOAUTH_DOMAIN ?? 'https://app.lumoauth.dev';
export const ORG_ID = process.env.EXPO_PUBLIC_LUMOAUTH_ORG_ID ?? '';
export const CLIENT_ID = process.env.EXPO_PUBLIC_LUMOAUTH_CLIENT_ID ?? '';
export const API_URL = process.env.EXPO_PUBLIC_API_URL ?? '';

// Matches the "scheme" field in app.json. Register this exact redirect URI in LumoAuth.
export const REDIRECT_URI = 'myapp://auth/callback';

export const isConfigured = Boolean(ORG_ID && CLIENT_ID);

export const auth = new AuthModule({
  baseUrl: DOMAIN,
  orgId: ORG_ID,
  clientId: CLIENT_ID,
});

// Token store backed by the Keychain (iOS) or Keystore (Android).
const secureStorage: TokenStorage = {
  name: 'expo-secure-store',
  async get() {
    const saved = await SecureStore.getItemAsync(STORAGE_KEY);
    if (!saved) {
      return EMPTY_TOKENS;
    }
    try {
      return JSON.parse(saved) as StoredTokens;
    } catch {
      return EMPTY_TOKENS;
    }
  },
  async set(tokens) {
    await SecureStore.setItemAsync(STORAGE_KEY, JSON.stringify(tokens));
  },
  async clear() {
    await SecureStore.deleteItemAsync(STORAGE_KEY);
  },
};

// Keeps tokens in secure storage and renews the access token before it expires.
export const session = new LumoAuthSession({
  auth,
  storage: secureStorage,
  redirectUri: REDIRECT_URI,
  crossTab: false,
});

// Client for LumoAuth permission checks using the active session token.
export const lumo = new LumoAuth({
  baseUrl: DOMAIN,
  orgId: ORG_ID,
  clientId: CLIENT_ID,
  token: async () => (await session.getToken()) ?? '',
});

export async function signIn(): Promise<void> {
  if (!isConfigured) {
    throw new Error(
      'Set EXPO_PUBLIC_LUMOAUTH_ORG_ID and EXPO_PUBLIC_LUMOAUTH_CLIENT_ID in .env first.',
    );
  }

  const { url, codeVerifier, state } = await auth.buildAuthorizationUrl({
    redirectUri: REDIRECT_URI,
  });

  const result = await WebBrowser.openAuthSessionAsync(url, REDIRECT_URI);
  if (result.type !== 'success') {
    return;
  }

  const params = new URL(result.url).searchParams;
  // Check the state first: another app can open myapp:// links too, and its
  // link must not reach the error text below.
  if (params.get('state') !== state) {
    throw new Error('Invalid OAuth callback: state mismatch.');
  }

  // access_denied: the person selected "Cancel and go back" on the consent screen.
  const oauthError = params.get('error');
  if (oauthError) {
    throw new Error(`Sign-in failed: ${params.get('error_description') ?? oauthError}`);
  }

  const code = params.get('code');
  if (!code) {
    throw new Error('Invalid OAuth callback: missing code.');
  }

  const tokens = await auth.exchangeCodeForTokens({
    code,
    codeVerifier,
    redirectUri: REDIRECT_URI,
  });
  await session.adopt(tokens);
}

export async function signOut(): Promise<void> {
  const { refreshToken } = session.getTokens();
  if (refreshToken) {
    // Revoking the refresh token also revokes access tokens issued with it.
    await auth
      .revokeToken(refreshToken, undefined, { tokenTypeHint: 'refresh_token' })
      .catch(() => {});
  }
  lumo.clearCache();
  await session.clearSession();
}

export async function getUserInfo(): Promise<UserInfo | null> {
  const token = await session.getToken();
  if (!token) {
    return null;
  }
  return auth.getUserInfo(token);
}

export async function callApi(url?: string): Promise<unknown> {
  const token = await session.getToken();
  if (!token) {
    throw new Error('Sign in before calling the API.');
  }

  const target = url || API_URL || auth.address.url('oauth.userinfo');
  const response = await fetch(target, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    },
  });

  if (!response.ok) {
    throw new Error(`API request failed with status ${response.status}`);
  }

  return response.json();
}
