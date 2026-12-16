import { Injectable, OnDestroy, signal } from '@angular/core';
import {
  AuthModule,
  LumoAuth,
  LumoAuthSession,
  type UserInfo,
} from '@lumoauth/client';
import { environment } from '../../environments/environment';

const PKCE_VERIFIER_KEY = 'lumoauth_pkce_verifier';
const PKCE_STATE_KEY = 'lumoauth_pkce_state';

@Injectable({ providedIn: 'root' })
export class LumoAuthService implements OnDestroy {
  private readonly redirectUri = `${window.location.origin}/auth/callback`;
  private readonly auth: AuthModule;
  private readonly session: LumoAuthSession;
  private readonly client: LumoAuth;
  private readonly unsubscribe: () => void;

  private readonly _isLoaded = signal(false);
  private readonly _isSignedIn = signal(false);
  private readonly _user = signal<UserInfo | null>(null);

  private userToken: string | null = null;
  private userPromise: Promise<void> | null = null;

  readonly isLoaded = this._isLoaded.asReadonly();
  readonly isSignedIn = this._isSignedIn.asReadonly();
  readonly user = this._user.asReadonly();
  readonly ready: Promise<void>;

  constructor() {
    this.auth = new AuthModule({
      baseUrl: environment.domain,
      orgId: environment.orgId,
      clientId: environment.clientId,
    });

    this.session = new LumoAuthSession({
      auth: this.auth,
      redirectUri: this.redirectUri,
      onTokens: (tokens) => {
        if (tokens.accessToken) {
          void this.loadUser(tokens.accessToken);
        }
      },
    });

    this.client = new LumoAuth({
      baseUrl: environment.domain,
      orgId: environment.orgId,
      clientId: environment.clientId,
      token: async () => (await this.session.getToken()) ?? '',
    });

    this.unsubscribe = this.session.subscribe(() => this.syncFromSession());
    this.ready = this.session
      .hydrate()
      .then(async () => {
        const token = this.session.getTokens().accessToken;
        if (token) {
          await this.loadUser(token);
        }
      })
      .catch(() => {
        this._isLoaded.set(true);
      });
  }

  async signIn(): Promise<void> {
    const { url, codeVerifier, state } = await this.session.buildAuthorizationUrl();
    sessionStorage.setItem(PKCE_VERIFIER_KEY, codeVerifier);
    sessionStorage.setItem(PKCE_STATE_KEY, state);
    window.location.href = url;
  }

  async handleCallback(): Promise<void> {
    const params = new URLSearchParams(window.location.search);
    const error = params.get('error');
    const errorDescription = params.get('error_description');
    if (error) {
      throw new Error(errorDescription ?? error);
    }

    const code = params.get('code');
    const returnedState = params.get('state');
    const codeVerifier = sessionStorage.getItem(PKCE_VERIFIER_KEY);
    const savedState = sessionStorage.getItem(PKCE_STATE_KEY);

    sessionStorage.removeItem(PKCE_VERIFIER_KEY);
    sessionStorage.removeItem(PKCE_STATE_KEY);

    if (!code || !codeVerifier || !savedState || returnedState !== savedState) {
      throw new Error('Invalid OAuth callback state or missing authorization code.');
    }

    const tokens = await this.auth.exchangeCodeForTokens({
      code,
      codeVerifier,
      redirectUri: this.redirectUri,
    });

    await this.ready;
    await this.session.adopt(tokens);
    await this.loadUser(tokens.access_token);
  }

  async signOut(): Promise<void> {
    const { accessToken, refreshToken, idToken } = this.session.getTokens();
    const logoutUrl = this.auth.buildEndSessionUrl({
      idTokenHint: idToken ?? undefined,
      // Register this address under Post-logout redirect URIs, with the slash.
      postLogoutRedirectUri: `${window.location.origin}/`,
    });

    // Revoking the refresh token also revokes the access tokens issued with it.
    const revocable = refreshToken ?? accessToken;
    if (revocable) {
      await this.auth.revokeToken(revocable, undefined, {
        tokenTypeHint: refreshToken ? 'refresh_token' : 'access_token',
      });
    }

    this.userToken = null;
    this.userPromise = null;
    this._user.set(null);
    this.client.clearCache();
    await this.session.clearSession(null, { emit: false });
    window.location.replace(logoutUrl);
  }

  async hasPermission(permission: string): Promise<boolean> {
    await this.ready;
    if (!this._isSignedIn()) {
      return false;
    }
    return this.client.permissions.check(permission);
  }

  ngOnDestroy(): void {
    this.unsubscribe();
    this.session.dispose();
  }

  private syncFromSession(): void {
    const snapshot = this.session.getSnapshot();
    this._isLoaded.set(snapshot.isLoaded);
    this._isSignedIn.set(snapshot.isSignedIn);
    if (!snapshot.isSignedIn) {
      this.userToken = null;
      this.userPromise = null;
      this._user.set(null);
      this.client.clearCache();
    }
  }

  private loadUser(accessToken: string): Promise<void> {
    if (this.userToken === accessToken && this.userPromise) {
      return this.userPromise;
    }
    this.userToken = accessToken;
    this.userPromise = this.auth
      .getUserInfo(accessToken)
      .then((profile) => {
        if (this.userToken === accessToken) {
          this._user.set(profile);
        }
      })
      .catch(() => {
        if (this.userToken === accessToken) {
          this._user.set(null);
        }
      });
    return this.userPromise;
  }
}
