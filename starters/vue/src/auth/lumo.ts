import { reactive, readonly } from 'vue';
import {
  AuthModule,
  LumoAuth,
  LumoAuthSession,
  type SessionState,
  type UserInfo,
} from '@lumoauth/client';

const PKCE_VERIFIER_KEY = 'lumoauth_pkce_verifier';
const PKCE_STATE_KEY = 'lumoauth_pkce_state';

const domain = import.meta.env.VITE_LUMOAUTH_DOMAIN || 'https://app.lumoauth.dev';
const orgId = import.meta.env.VITE_LUMOAUTH_ORG_ID ?? '';
const clientId = import.meta.env.VITE_LUMOAUTH_CLIENT_ID ?? '';
const redirectUri = `${window.location.origin}/auth/callback`;

export const authModule = new AuthModule({
  baseUrl: domain,
  orgId,
  clientId,
});

export const session = new LumoAuthSession({
  auth: authModule,
  redirectUri,
});

export const lumoClient = new LumoAuth({
  baseUrl: domain,
  orgId,
  clientId,
  token: async () => (await session.getToken()) ?? '',
});

export interface AuthState extends SessionState {
  user: UserInfo | null;
  isConfigured: boolean;
}

const state = reactive<AuthState>({
  ...session.getSnapshot(),
  user: null,
  isConfigured: Boolean(orgId && clientId),
});

let hydratePromise: Promise<void> | null = null;
let userPromise: Promise<void> | null = null;

async function loadUser(accessToken?: string): Promise<void> {
  if (userPromise) return userPromise;
  userPromise = (async () => {
    const token = accessToken ?? (await session.getToken());
    if (!token) {
      state.user = null;
      return;
    }
    try {
      state.user = await authModule.getUserInfo(token);
    } catch {
      // Keep the session active if /userinfo fails transiently.
    }
  })().finally(() => {
    userPromise = null;
  });
  return userPromise;
}

session.subscribe(() => {
  const snapshot = session.getSnapshot();
  state.status = snapshot.status;
  state.isLoaded = snapshot.isLoaded;
  state.isSignedIn = snapshot.isSignedIn;
  state.error = snapshot.error;

  if (!snapshot.isSignedIn) {
    state.user = null;
    lumoClient.clearCache();
  } else if (!state.user) {
    void loadUser();
  }
});

export function initAuth(): Promise<void> {
  if (!hydratePromise) {
    hydratePromise = session.hydrate().then(async () => {
      if (session.getSnapshot().isSignedIn) {
        await loadUser();
      }
    });
  }
  return hydratePromise;
}

export async function signIn(): Promise<void> {
  if (!state.isConfigured) {
    throw new Error('Set VITE_LUMOAUTH_ORG_ID and VITE_LUMOAUTH_CLIENT_ID in .env first.');
  }
  const { url, codeVerifier, state: pkceState } = await session.buildAuthorizationUrl();
  sessionStorage.setItem(PKCE_VERIFIER_KEY, codeVerifier);
  sessionStorage.setItem(PKCE_STATE_KEY, pkceState);
  window.location.href = url;
}

export async function handleCallback(search: string = window.location.search): Promise<void> {
  await initAuth();

  const params = new URLSearchParams(search);
  const errorParam = params.get('error');
  const errorDescription = params.get('error_description');
  const code = params.get('code');
  const returnedState = params.get('state');

  const codeVerifier = sessionStorage.getItem(PKCE_VERIFIER_KEY);
  const savedState = sessionStorage.getItem(PKCE_STATE_KEY);
  sessionStorage.removeItem(PKCE_VERIFIER_KEY);
  sessionStorage.removeItem(PKCE_STATE_KEY);

  if (errorParam) {
    throw new Error(errorDescription || errorParam);
  }
  if (!code || !codeVerifier || !savedState || returnedState !== savedState) {
    throw new Error('Invalid or expired sign-in callback. Please sign in again.');
  }

  const tokens = await authModule.exchangeCodeForTokens({
    code,
    codeVerifier,
    redirectUri,
  });

  await session.adopt(tokens);
  await loadUser(tokens.access_token);
}

export async function signOut(): Promise<void> {
  const { accessToken, refreshToken, idToken } = session.getTokens();
  const logoutUrl = authModule.buildEndSessionUrl({
    idTokenHint: idToken ?? undefined,
    // Register this address under Post-logout redirect URIs, with the slash.
    postLogoutRedirectUri: `${window.location.origin}/`,
  });

  // Revoking the refresh token also revokes the access tokens issued with it.
  const revocable = refreshToken ?? accessToken;
  if (revocable) {
    await authModule.revokeToken(revocable, undefined, {
      tokenTypeHint: refreshToken ? 'refresh_token' : 'access_token',
    });
  }
  lumoClient.clearCache();
  state.user = null;
  await session.clearSession(null, { emit: false });
  window.location.replace(logoutUrl);
}

export async function checkPermission(permission: string): Promise<boolean> {
  return lumoClient.permissions.check(permission);
}

export const authState = readonly(state);

export function useAuth() {
  return {
    state: authState,
    initAuth,
    signIn,
    handleCallback,
    signOut,
    checkPermission,
  };
}
