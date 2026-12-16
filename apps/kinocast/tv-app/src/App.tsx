import * as React from 'react';
import {
  ExternalLink,
  LogOut,
  Radio,
  ShieldCheck,
  Trash2,
  Tv,
  X,
} from 'lucide-react';
import {
  ApiRequestError,
  fetchHealth,
  fetchHouseholdDevices,
  fetchHouseholdProfiles,
  fetchProfileCatalog,
  getOrCreateTvDeviceId,
  registerTvDevice,
  revokeHouseholdDevice,
  signOutTvDevice,
  startTitleStream,
  type CatalogTitle,
  type FlowStep,
  type HealthResponse,
  type HouseholdDevicesResponse,
  type HouseholdInfo,
  type HouseholdProfile,
  type StreamSession,
  type ViewerInfo,
} from './lib/api';
import { loadConfig } from './lib/config';
import { createTvAuthRuntime, type TokenResponse } from './lib/deviceAuth';
import { ConfigCheck } from './components/ConfigCheck';
import { DeviceCodeScreen } from './components/DeviceCodeScreen';
import { HowThisWorks } from './components/HowThisWorks';
import { Player } from './components/Player';
import { ProfilePicker } from './components/ProfilePicker';

export function App() {
  const config = React.useMemo(() => loadConfig(), []);
  const deviceId = React.useMemo(() => getOrCreateTvDeviceId(), []);
  const deviceName = 'Living Room TV';

  const [apiHealth, setApiHealth] = React.useState<HealthResponse | null>(null);
  const [apiHealthError, setApiHealthError] = React.useState<string | null>(null);
  const [healthChecked, setHealthChecked] = React.useState(false);

  const [steps, setSteps] = React.useState<FlowStep[]>([]);
  const [accessToken, setAccessToken] = React.useState<string | null>(null);
  const [idToken, setIdToken] = React.useState<string | null>(null);
  const [signedIn, setSignedIn] = React.useState(false);
  const [remoteLogoutMessage, setRemoteLogoutMessage] = React.useState<string | null>(null);

  const [viewer, setViewer] = React.useState<ViewerInfo | null>(null);
  const [household, setHousehold] = React.useState<HouseholdInfo | null>(null);
  const [profiles, setProfiles] = React.useState<HouseholdProfile[]>([]);
  const [loadingProfiles, setLoadingProfiles] = React.useState(false);
  const [deniedBanner, setDeniedBanner] = React.useState<string | null>(null);

  const [selectedProfile, setSelectedProfile] = React.useState<HouseholdProfile | null>(null);
  const [catalogTitles, setCatalogTitles] = React.useState<CatalogTitle[]>([]);
  const [activeStream, setActiveStream] = React.useState<StreamSession | null>(null);

  const [sseConnected, setSseConnected] = React.useState(false);
  const [rotationCount, setRotationCount] = React.useState(0);
  const [rotating, setRotating] = React.useState(false);
  const [rotationNote, setRotationNote] = React.useState<string | null>(null);

  const [devicesOpen, setDevicesOpen] = React.useState(false);
  const [devicesData, setDevicesData] = React.useState<HouseholdDevicesResponse | null>(null);
  const [removingDeviceId, setRemovingDeviceId] = React.useState<string | null>(null);

  const eventSourceRef = React.useRef<EventSource | null>(null);

  const pushSteps = React.useCallback((incoming: FlowStep | FlowStep[]) => {
    const list = Array.isArray(incoming) ? incoming : [incoming];
    setSteps((prev) => [...prev, ...list].slice(-40));
  }, []);

  // Create `@lumoauth/client` AuthModule + LumoAuthSession once config is valid.
  const runtime = React.useMemo(() => {
    if (!config.isComplete) return null;
    return createTvAuthRuntime({
      baseUrl: config.lumoAuthUrl,
      orgId: config.orgId,
      clientId: config.clientId,
      onStep: (step) => pushSteps(step),
    });
  }, [config.isComplete, config.lumoAuthUrl, config.orgId, config.clientId, pushSteps]);

  React.useEffect(() => {
    return () => {
      runtime?.dispose();
    };
  }, [runtime]);

  // First-run streaming API health check.
  React.useEffect(() => {
    let active = true;
    fetchHealth(config.apiUrl)
      .then((h) => {
        if (!active) return;
        setApiHealth(h);
        setApiHealthError(null);
      })
      .catch((err) => {
        if (!active) return;
        setApiHealthError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (active) setHealthChecked(true);
      });
    return () => {
      active = false;
    };
  }, [config.apiUrl]);

  const reconnectTimerRef = React.useRef<number | null>(null);

  const disconnectSse = React.useCallback(() => {
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
      eventSourceRef.current = null;
    }
    setSseConnected(false);
  }, []);

  const handleForcedSignOut = React.useCallback(
    async (message: string, traceStep?: FlowStep) => {
      disconnectSse();
      if (traceStep) pushSteps(traceStep);
      await runtime?.session.clearSession('remote_logout');
      setSignedIn(false);
      setAccessToken(null);
      setIdToken(null);
      setViewer(null);
      setHousehold(null);
      setProfiles([]);
      setSelectedProfile(null);
      setCatalogTitles([]);
      setActiveStream(null);
      setDevicesOpen(false);
      setRotationNote(null);
      setRemoteLogoutMessage(message);
    },
    [disconnectSse, pushSteps, runtime],
  );

  /**
   * Registers the TV with its current access token and opens the sign-out stream.
   * A stream ticket works once, so every reconnect registers again.
   */
  const connectTv = React.useCallback(
    async (token: string) => {
      const reg = await registerTvDevice(config.apiUrl, token, deviceId, deviceName);
      pushSteps(reg.traces);
      disconnectSse();

      const streamUrl = `${config.apiUrl}/api/devices/${encodeURIComponent(reg.device.deviceId)}/events`;
      const es = new EventSource(`${streamUrl}?ticket=${encodeURIComponent(reg.streamTicket)}`);
      eventSourceRef.current = es;

      const reconnect = async () => {
        const fresh = await runtime?.session.getToken();
        if (!fresh) {
          await handleForcedSignOut('The refresh token of this TV no longer works. Sign in again to watch.');
          return;
        }
        try {
          await connectTv(fresh);
        } catch (err) {
          if (err instanceof ApiRequestError && err.status === 401) {
            await handleForcedSignOut('LumoAuth no longer accepts the token of this TV. Sign in again to watch.');
            return;
          }
          // The API is down or restarting. Try again.
          reconnectTimerRef.current = window.setTimeout(() => void reconnect(), 3000);
        }
      };

      es.addEventListener('connected', () => {
        setSseConnected(true);
        pushSteps({
          id: crypto.randomUUID(),
          title: 'Opened the sign-out stream of this TV',
          state: 'done',
          request: { method: 'GET', url: streamUrl },
          status: 200,
          note: 'The streaming API asks LumoAuth every few seconds whether the token of this TV still works, and sends a logout event here when it does not.',
          docsHref: 'https://docs.lumoauth.dev/oauth/token-management',
        });
      });

      // The access token is about to expire: rotate, and register the new one.
      es.addEventListener('refresh', () => void reconnect());

      es.addEventListener('logout', (ev) => {
        let detail: Record<string, unknown> = {};
        try {
          detail = JSON.parse((ev as MessageEvent).data) as Record<string, unknown>;
        } catch {
          // Keep the default message.
        }
        const msg = typeof detail.message === 'string' ? detail.message : 'This TV was signed out.';
        void handleForcedSignOut(msg, {
          id: crypto.randomUUID(),
          title: 'Received a logout event: the TV signed out',
          state: 'done',
          request: { method: 'GET', url: streamUrl },
          status: 200,
          note: msg,
          payload: detail,
          docsHref: typeof detail.docsHref === 'string' ? detail.docsHref : 'https://docs.lumoauth.dev/oauth/logout',
        });
      });

      es.onerror = () => {
        if (eventSourceRef.current !== es) return;
        disconnectSse();
        reconnectTimerRef.current = window.setTimeout(() => void reconnect(), 3000);
      };
    },
    [config.apiUrl, deviceId, deviceName, disconnectSse, handleForcedSignOut, pushSteps, runtime],
  );

  // Register the TV, open its sign-out stream, and load the profiles.
  const hydrateSignedInTv = React.useCallback(
    async (token: string, currentIdToken: string | null) => {
      setLoadingProfiles(true);
      setDeniedBanner(null);
      setAccessToken(token);
      setIdToken(currentIdToken);

      try {
        await connectTv(token);
        const profData = await fetchHouseholdProfiles(config.apiUrl, token, deviceId);
        pushSteps(profData.traces);
        setViewer(profData.viewer);
        setHousehold(profData.household);
        setProfiles(profData.profiles);
        setSignedIn(true);
      } catch (err) {
        await handleForcedSignOut(
          err instanceof ApiRequestError && err.status === 401
            ? 'The session of this TV ended. Sign in again to watch.'
            : `The streaming API did not accept this TV: ${err instanceof Error ? err.message : String(err)}`,
        );
      } finally {
        setLoadingProfiles(false);
      }
    },
    [config.apiUrl, connectTv, deviceId, handleForcedSignOut, pushSteps],
  );

  // Hydrate persisted `@lumoauth/client` LumoAuthSession on boot.
  React.useEffect(() => {
    if (!runtime || !healthChecked) return;
    if (!config.isComplete || (apiHealth && !apiHealth.configured)) return;
    let active = true;

    async function restoreSession() {
      await runtime!.session.hydrate();
      if (!active) return;
      const snap = runtime!.session.getSnapshot();
      const stored = runtime!.session.getTokens();
      if (snap.isSignedIn && stored.accessToken) {
        const fresh = await runtime!.session.getToken();
        if (active && fresh) {
          const latest = runtime!.session.getTokens();
          await hydrateSignedInTv(fresh, latest.idToken);
        }
      }
    }

    // A task later, so that React StrictMode's first mount does not register the TV twice.
    const start = window.setTimeout(() => void restoreSession(), 0);
    return () => {
      window.clearTimeout(start);
      active = false;
      disconnectSse();
    };
  }, [runtime, healthChecked, config.isComplete, apiHealth, hydrateSignedInTv, disconnectSse]);

  const handleDeviceAuthorized = React.useCallback(
    async (tokens: TokenResponse) => {
      if (!runtime) return;
      setRemoteLogoutMessage(null);
      await runtime.session.adopt(tokens);
      const stored = runtime.session.getTokens();
      if (stored.accessToken) {
        await hydrateSignedInTv(stored.accessToken, stored.idToken);
      }
    },
    [runtime, hydrateSignedInTv],
  );

  const getFreshTokenOrSignOut = React.useCallback(async (): Promise<string | null> => {
    if (!runtime) return null;
    const token = await runtime.session.getToken();
    if (!token) {
      await handleForcedSignOut('Your refresh token is no longer valid. Sign in again to watch.');
      return null;
    }
    const stored = runtime.session.getTokens();
    setAccessToken(token);
    setIdToken(stored.idToken);
    return token;
  }, [runtime, handleForcedSignOut]);

  const handleRefreshProfiles = async () => {
    const token = await getFreshTokenOrSignOut();
    if (!token) return;
    setLoadingProfiles(true);
    setDeniedBanner(null);
    try {
      const data = await fetchHouseholdProfiles(config.apiUrl, token, deviceId);
      pushSteps(data.traces);
      setViewer(data.viewer);
      setHousehold(data.household);
      setProfiles(data.profiles);
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 401) {
        await handleForcedSignOut('Session revoked or expired. Sign in again to watch.');
        return;
      }
      setDeniedBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingProfiles(false);
    }
  };

  const handleSelectProfile = async (profile: HouseholdProfile) => {
    const token = await getFreshTokenOrSignOut();
    if (!token) return;
    setDeniedBanner(null);
    try {
      const data = await fetchProfileCatalog(config.apiUrl, token, deviceId, profile.id);
      pushSteps(data.traces);
      setSelectedProfile(profile);
      setCatalogTitles(data.titles);
      setActiveStream(null);
    } catch (err) {
      if (err instanceof ApiRequestError) {
        if (err.traces.length) pushSteps(err.traces);
        if (err.status === 401) {
          await handleForcedSignOut('This TV session was revoked. Sign in again to continue.');
          return;
        }
        setDeniedBanner(err.message);
        return;
      }
      setDeniedBanner(err instanceof Error ? err.message : String(err));
    }
  };

  const handlePlayTitle = async (title: CatalogTitle) => {
    const token = await getFreshTokenOrSignOut();
    if (!token) return;
    try {
      const data = await startTitleStream(config.apiUrl, token, deviceId, title.id);
      pushSteps(data.traces);
      setActiveStream(data.stream);
    } catch (err) {
      if (err instanceof ApiRequestError) {
        if (err.traces.length) pushSteps(err.traces);
        if (err.status === 401) {
          await handleForcedSignOut('Playback stopped: this TV session was revoked.');
          return;
        }
      }
      setDeniedBanner(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRotateRefreshToken = async () => {
    if (!runtime) return;
    setRotating(true);
    setRotationNote(null);
    const before = runtime.session.getTokens();
    try {
      if (!before.refreshToken) {
        setRotationNote('No refresh token stored in this session.');
        return;
      }
      // Call `auth.refreshToken()` directly so the user can trigger rotation on demand
      // (even before the 60s proactive window) and adopt the rotated pair in LumoAuthSession.
      const rotated = await runtime.auth.refreshToken(before.refreshToken);
      await runtime.session.adopt(rotated);
      const after = runtime.session.getTokens();
      setAccessToken(after.accessToken);
      setIdToken(after.idToken);
      setRotationCount((c) => c + 1);
      const didRotate = Boolean(after.refreshToken && after.refreshToken !== before.refreshToken);
      setRotationNote(
        didRotate
          ? `Refresh token rotated (${rotated.expires_in}s access token issued). The previous refresh token is now spent.`
          : `Fresh access token issued (${rotated.expires_in}s).`,
      );
    } catch (err) {
      await handleForcedSignOut(
        `Refresh token rotation failed (${err instanceof Error ? err.message : String(err)}). Sign in again.`,
      );
    } finally {
      setRotating(false);
    }
  };

  const handleOpenDevices = async () => {
    const token = await getFreshTokenOrSignOut();
    if (!token) return;
    setDevicesOpen(true);
    try {
      const data = await fetchHouseholdDevices(config.apiUrl, token, deviceId);
      pushSteps(data.traces);
      setDevicesData(data);
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 401) {
        await handleForcedSignOut('This TV session was revoked.');
      }
    }
  };

  const handleRemoveDevice = async (targetDeviceId: string) => {
    const token = await getFreshTokenOrSignOut();
    if (!token) return;
    setRemovingDeviceId(targetDeviceId);
    try {
      const result = await revokeHouseholdDevice(config.apiUrl, token, deviceId, targetDeviceId);
      pushSteps(result.traces);
      // If the owner removed this TV itself, SSE logout handles sign-out right away;
      // refresh the modal list when removing another TV.
      if (targetDeviceId !== deviceId) {
        const refreshed = await fetchHouseholdDevices(config.apiUrl, token, deviceId);
        setDevicesData(refreshed);
      }
    } catch (err) {
      if (err instanceof ApiRequestError) {
        if (err.traces.length) pushSteps(err.traces);
        if (err.status === 401) return; // The logout event signs this TV out.
      }
      setDeniedBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setRemovingDeviceId(null);
    }
  };

  const handleLocalSignOut = async () => {
    if (!runtime) return;
    const stored = runtime.session.getTokens();
    if (stored.accessToken) await signOutTvDevice(config.apiUrl, stored.accessToken, deviceId);
    const revocable = stored.refreshToken || stored.accessToken;
    if (revocable) {
      await runtime.auth.revokeToken(revocable, stored.accessToken ?? undefined, {
        tokenTypeHint: stored.refreshToken ? 'refresh_token' : 'access_token',
      });
    }
    await handleForcedSignOut('You signed out on this TV.');
  };

  const needsSetup = !config.isComplete || (apiHealth !== null && !apiHealth.configured);

  if (needsSetup) {
    return <ConfigCheck config={config} apiHealth={apiHealth} apiError={apiHealthError} />;
  }

  return (
    <div className="tv-shell">
      <header className="tv-topbar">
        <div className="tv-brand">
          <div className="tv-brand-mark" aria-hidden="true">
            K
          </div>
          <div>
            <div style={{ fontWeight: 800, fontSize: '1.08rem', letterSpacing: '-0.02em' }}>
              Kinocast
            </div>
            <div className="muted" style={{ fontSize: '0.78rem' }}>
              {deviceName} &middot; {config.orgId}
            </div>
          </div>
        </div>

        <div className="row-wrap">
          {signedIn && viewer && (
            <>
              <span className={`badge ${sseConnected ? 'badge-ok' : 'badge-warn'}`}>
                <Radio size={12} aria-hidden="true" />
                {sseConnected ? 'Sign-out stream live' : 'Reconnecting'}
              </span>
              <span className="badge">
                <ShieldCheck size={13} aria-hidden="true" />
                {viewer.email || viewer.name}
              </span>
              <button type="button" className="btn btn-sm" onClick={handleLocalSignOut}>
                <LogOut size={14} aria-hidden="true" />
                Sign out
              </button>
            </>
          )}
        </div>
      </header>

      <div className="tv-workspace">
        <main className="tv-stage">
          {!signedIn && runtime && (
            <DeviceCodeScreen
              runtime={runtime}
              deviceName={deviceName}
              portalBase={config.portalBase}
              remoteLogoutMessage={remoteLogoutMessage}
              onDismissLogoutBanner={() => setRemoteLogoutMessage(null)}
              onAuthorized={handleDeviceAuthorized}
            />
          )}

          {signedIn && viewer && household && !selectedProfile && (
            <ProfilePicker
              viewer={viewer}
              household={household}
              profiles={profiles}
              loading={loadingProfiles}
              deniedBanner={deniedBanner}
              portalBase={config.portalBase}
              accountAppsUrl={config.accountAppsUrl}
              onSelectProfile={handleSelectProfile}
              onRefreshProfiles={handleRefreshProfiles}
              onOpenDevices={handleOpenDevices}
            />
          )}

          {signedIn && selectedProfile && (
            <Player
              profile={selectedProfile}
              titles={catalogTitles}
              activeStream={activeStream}
              sseConnected={sseConnected}
              rotationCount={rotationCount}
              rotating={rotating}
              rotationNote={rotationNote}
              accountAppsUrl={config.accountAppsUrl}
              onPlayTitle={handlePlayTitle}
              onRotateRefreshToken={handleRotateRefreshToken}
              onBackToProfiles={() => {
                setSelectedProfile(null);
                setActiveStream(null);
              }}
              onOpenDevices={handleOpenDevices}
            />
          )}

          {devicesOpen && devicesData && (
            <section className="card" aria-label="Connected household TVs">
              <div className="card-header">
                <div className="row-wrap">
                  <Tv size={17} aria-hidden="true" />
                  <strong>Connected TVs</strong>
                  {devicesData.isOwner && <span className="badge badge-ok">Household owner</span>}
                </div>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={() => setDevicesOpen(false)}
                  aria-label="Close devices panel"
                >
                  <X size={16} aria-hidden="true" />
                </button>
              </div>
              <div className="card-body stack-md">
                <div className="callout row-between">
                  <span>
                    Removing a TV ends every LumoAuth session and token of the account on it. You can
                    also remove a TV from your phone, or remove the access of the Kinocast TV
                    application under Authorized apps in your LumoAuth account.
                  </span>
                  <div className="row-wrap">
                    <a href={devicesData.householdUrl} target="_blank" rel="noreferrer" className="btn btn-sm">
                      <ExternalLink size={13} aria-hidden="true" />
                      Phone page
                    </a>
                    <a href={devicesData.accountAppsUrl} target="_blank" rel="noreferrer" className="btn btn-sm">
                      <ExternalLink size={13} aria-hidden="true" />
                      Authorized apps
                    </a>
                  </div>
                </div>

                <div className="stack-sm">
                  {devicesData.devices.map((dev) => (
                    <div key={dev.deviceId} className="callout row-between">
                      <div className="stack-sm">
                        <div className="row-wrap">
                          <strong>{dev.deviceName}</strong>
                          <code>{dev.deviceId}</code>
                          <span className={`badge ${dev.status === 'active' ? 'badge-ok' : 'badge-err'}`}>
                            {dev.status}
                          </span>
                          {dev.deviceId === deviceId && <span className="badge">This TV</span>}
                        </div>
                        <span className="muted" style={{ fontSize: '0.82rem' }}>
                          Account: {dev.email || dev.sub} &middot; Screen: {dev.liveSseConnections > 0 ? 'on' : 'off'}
                        </span>
                      </div>

                      {dev.status === 'active' && (
                        <button
                          type="button"
                          className="btn btn-sm btn-danger"
                          disabled={removingDeviceId === dev.deviceId}
                          onClick={() => handleRemoveDevice(dev.deviceId)}
                        >
                          <Trash2 size={14} aria-hidden="true" />
                          {removingDeviceId === dev.deviceId ? 'Removing...' : 'Remove TV'}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </section>
          )}
        </main>

        <HowThisWorks
          steps={steps}
          accessToken={accessToken}
          idToken={idToken}
          onClear={() => setSteps([])}
        />
      </div>
    </div>
  );
}
