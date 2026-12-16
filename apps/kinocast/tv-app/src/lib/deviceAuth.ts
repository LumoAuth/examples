// Device Authorization Grant (RFC 8628) and rotating refresh token runtime
// built directly on `@lumoauth/client` (`AuthModule` + `LumoAuthSession`).

import {
  AuthModule,
  LumoAuthSession,
  localStorageAdapter,
  type DeviceAuthorization,
  type TokenResponse,
} from '@lumoauth/client';
import type { FlowStep } from './api';

let stepCounter = 0;
const stepId = (kind: string) => `${kind}-${(stepCounter += 1)}`;

export interface PollUpdate {
  attempt: number;
  status: 'waiting' | 'slow_down';
  error: 'authorization_pending' | 'slow_down';
  intervalSeconds: number;
}

export interface TvAuthRuntime {
  auth: AuthModule;
  session: LumoAuthSession;
  setPollObserver: (fn: ((update: PollUpdate) => void) | null) => void;
  resetPollMetrics: (initialInterval: number) => void;
  dispose: () => void;
}

/**
 * Creates a `@lumoauth/client` `AuthModule` + `LumoAuthSession` pair with an
 * instrumented `fetch` wrapper so every real RFC 8628 device authorization,
 * polling response (`authorization_pending`, `slow_down`, `200 OK`), and
 * rotating refresh-token exchange is recorded live in "How this works".
 */
export function createTvAuthRuntime({
  baseUrl,
  orgId,
  clientId,
  onStep,
}: {
  baseUrl: string;
  orgId: string;
  clientId: string;
  onStep: (step: FlowStep) => void;
}): TvAuthRuntime {
  let pollAttempt = 0;
  let currentInterval = 5;
  let pollObserver: ((update: PollUpdate) => void) | null = null;

  const instrumentedFetch: typeof globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method || 'GET').toUpperCase();
    const started = Date.now();
    const response = await globalThis.fetch(input, init);
    const elapsedMs = Date.now() - started;

    const cloned = response.clone();
    const body = (await cloned.json().catch(() => null)) as Record<string, unknown> | null;
    const requestForm =
      init?.body instanceof URLSearchParams
        ? init.body
        : typeof init?.body === 'string'
          ? new URLSearchParams(init.body)
          : null;
    const grantType = requestForm?.get('grant_type') || '';

    if (url.endsWith('/oauth/device_authorization')) {
      onStep({
        id: stepId('device-auth'),
        title: 'TV requested a device code and user code (RFC 8628)',
        state: response.ok ? 'done' : 'failed',
        request: { method, url },
        status: response.status,
        elapsedMs,
        note: response.ok
          ? `LumoAuth issued user code ${String(body?.user_code ?? '')} (expires in ${String(body?.expires_in ?? '')}s, poll every ${String(body?.interval ?? 5)}s).`
          : undefined,
        error: !response.ok ? String(body?.error_description || body?.error || `HTTP ${response.status}`) : undefined,
        payload: response.ok
          ? {
              user_code: body?.user_code,
              verification_uri: body?.verification_uri,
              expires_in: body?.expires_in,
              interval: body?.interval,
            }
          : body ?? undefined,
        docsHref: 'https://docs.lumoauth.dev/oauth/device',
      });
    } else if (url.endsWith('/oauth/token') && grantType === 'urn:ietf:params:oauth:grant-type:device_code') {
      pollAttempt += 1;
      const errCode = typeof body?.error === 'string' ? body.error : null;

      if (response.ok) {
        onStep({
          id: stepId('device-token-ok'),
          title: `TV poll #${pollAttempt} approved — received JWT access token and rotating refresh token`,
          state: 'done',
          request: { method, url },
          status: response.status,
          elapsedMs,
          note: `Access token valid for ${String(body?.expires_in ?? '')}s; refresh token issued: ${body?.refresh_token ? 'yes' : 'no'}.`,
          token: typeof body?.access_token === 'string' ? body.access_token : undefined,
          docsHref: 'https://docs.lumoauth.dev/oauth/device',
        });
      } else if (errCode === 'authorization_pending') {
        pollObserver?.({
          attempt: pollAttempt,
          status: 'waiting',
          error: 'authorization_pending',
          intervalSeconds: currentInterval,
        });
        onStep({
          id: stepId('device-poll-pending'),
          title: `TV polled /oauth/token (attempt #${pollAttempt}): authorization_pending`,
          state: 'done',
          request: { method, url },
          status: response.status,
          elapsedMs,
          note: `Viewer has not approved on their phone yet. Waiting ${currentInterval}s before the next poll.`,
          docsHref: 'https://docs.lumoauth.dev/oauth/device',
        });
      } else if (errCode === 'slow_down') {
        currentInterval += 5;
        pollObserver?.({
          attempt: pollAttempt,
          status: 'slow_down',
          error: 'slow_down',
          intervalSeconds: currentInterval,
        });
        onStep({
          id: stepId('device-poll-slowdown'),
          title: `TV polled too quickly (attempt #${pollAttempt}): slow_down`,
          state: 'done',
          request: { method, url },
          status: response.status,
          elapsedMs,
          note: `RFC 8628 §3.5 backoff applied: increased polling interval by 5s to every ${currentInterval}s.`,
          docsHref: 'https://docs.lumoauth.dev/oauth/device',
        });
      } else {
        onStep({
          id: stepId('device-poll-err'),
          title: `Device sign-in ended (${errCode || `HTTP ${response.status}`})`,
          state: 'failed',
          request: { method, url },
          status: response.status,
          elapsedMs,
          error: String(body?.error_description || errCode || `HTTP ${response.status}`),
          docsHref: 'https://docs.lumoauth.dev/oauth/device',
        });
      }
    } else if (url.endsWith('/oauth/token') && grantType === 'refresh_token') {
      onStep({
        id: stepId('refresh-rotate'),
        title: response.ok
          ? 'Rotated refresh token for a fresh TV access token'
          : 'Refresh token rejected (session revoked or token already spent)',
        state: response.ok ? 'done' : 'failed',
        request: { method, url },
        status: response.status,
        elapsedMs,
        note: response.ok
          ? `LumoAuth issued a fresh access token (${String(body?.expires_in ?? '')}s) and rotated the refresh token so the TV stays signed in.`
          : undefined,
        error: !response.ok ? String(body?.error_description || body?.error || `HTTP ${response.status}`) : undefined,
        token: response.ok && typeof body?.access_token === 'string' ? body.access_token : undefined,
        docsHref: 'https://docs.lumoauth.dev/oauth/token-management',
      });
    } else if (url.endsWith('/oauth/revoke')) {
      onStep({
        id: stepId('revoke'),
        title: 'Revoked TV refresh token (RFC 7009)',
        state: response.ok ? 'done' : 'failed',
        request: { method, url },
        status: response.status,
        elapsedMs,
        note: 'Sign-out revoked the refresh token and its issued access tokens at LumoAuth.',
        docsHref: 'https://docs.lumoauth.dev/oauth/introspect',
      });
    }

    return response;
  };

  const auth = new AuthModule({
    baseUrl,
    orgId,
    clientId,
    fetch: instrumentedFetch,
  });

  const session = new LumoAuthSession({
    auth,
    redirectUri: typeof window !== 'undefined' ? window.location.origin : 'http://localhost:5174',
    scope: 'openid profile email',
    storage: localStorageAdapter(),
  });

  return {
    auth,
    session,
    setPollObserver(fn) {
      pollObserver = fn;
    },
    resetPollMetrics(initialInterval: number) {
      pollAttempt = 0;
      currentInterval = initialInterval > 0 ? initialInterval : 5;
    },
    dispose() {
      pollObserver = null;
      session.dispose();
    },
  };
}

export type { DeviceAuthorization, TokenResponse };
