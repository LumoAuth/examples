import * as React from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  MonitorSmartphone,
  RotateCw,
  ShieldAlert,
  Smartphone,
  X,
} from 'lucide-react';
import QRCode from 'qrcode';
import {
  LumoAuthApprovalDeniedError,
  LumoAuthApprovalTimeoutError,
  type DeviceAuthorization,
  type TokenResponse,
} from '@lumoauth/client';
import type { TvAuthRuntime } from '../lib/deviceAuth';

export type DeviceCodeStatus =
  | 'loading'
  | 'waiting'
  | 'slow_down'
  | 'connected'
  | 'denied'
  | 'expired'
  | 'error';

interface DeviceCodeScreenProps {
  runtime: TvAuthRuntime;
  deviceName: string;
  portalBase: string;
  remoteLogoutMessage: string | null;
  onDismissLogoutBanner: () => void;
  onAuthorized: (tokens: TokenResponse) => void;
}

function useCountdown(expiresAtMs: number | null, active: boolean) {
  const [now, setNow] = React.useState<number | null>(null);
  React.useEffect(() => {
    if (!active || !expiresAtMs) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [active, expiresAtMs]);

  if (!expiresAtMs || now === null) return null;
  const left = Math.max(0, Math.floor((expiresAtMs - now) / 1000));
  return {
    left,
    text: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`,
  };
}

/**
 * 10-foot living-room Device Authorization Grant (RFC 8628) activation screen.
 * Modeled on LumoAuth's `device-code` registry pattern:
 *   1. Requests `device_code` + `user_code` via `@lumoauth/client` `AuthModule.deviceAuthorization()`.
 *   2. Shows a huge user code, verification URL, and locally rendered QR code.
 *   3. Polls `/oauth/token` via `AuthModule.pollDeviceToken()` with live
 *      `authorization_pending` and `slow_down` RFC 8628 state reporting.
 */
export function DeviceCodeScreen({
  runtime,
  deviceName,
  portalBase,
  remoteLogoutMessage,
  onDismissLogoutBanner,
  onAuthorized,
}: DeviceCodeScreenProps) {
  const [status, setStatus] = React.useState<DeviceCodeStatus>('loading');
  const [authData, setAuthData] = React.useState<DeviceAuthorization | null>(null);
  const [expiresAtMs, setExpiresAtMs] = React.useState<number | null>(null);
  const [qrDataUrl, setQrDataUrl] = React.useState<string | null>(null);
  const [pollCount, setPollCount] = React.useState(0);
  const [pollInterval, setPollInterval] = React.useState(5);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState(false);
  const [attemptSeed, setAttemptSeed] = React.useState(0);

  const waiting = status === 'waiting' || status === 'slow_down';
  const countdown = useCountdown(expiresAtMs, waiting);
  const shownStatus: DeviceCodeStatus =
    waiting && countdown && countdown.left === 0 ? 'expired' : status;

  React.useEffect(() => {
    const controller = new AbortController();
    let active = true;

    async function runDeviceFlow() {
      setStatus('loading');
      setErrorMessage(null);
      setPollCount(0);
      setQrDataUrl(null);

      try {
        const start = await runtime.auth.deviceAuthorization({
          scope: 'openid profile email',
        });
        if (!active || controller.signal.aborted) return;

        setAuthData(start);
        setExpiresAtMs(Date.now() + start.expiresIn * 1000);
        setPollInterval(start.interval);
        runtime.resetPollMetrics(start.interval);
        setStatus('waiting');

        const qrTarget = start.verificationUriComplete || start.verificationUri;
        try {
          const dataUrl = await QRCode.toDataURL(qrTarget, {
            width: 220,
            margin: 1,
            color: { dark: '#04070e', light: '#ffffff' },
          });
          if (active) setQrDataUrl(dataUrl);
        } catch {
          // QR code is optional; the user code and URI remain visible.
        }

        runtime.setPollObserver((update) => {
          if (!active) return;
          setPollCount(update.attempt);
          setPollInterval(update.intervalSeconds);
          setStatus(update.status);
        });

        const tokens = await runtime.auth.pollDeviceToken(start.deviceCode, {
          interval: start.interval,
          expiresIn: start.expiresIn,
          signal: controller.signal,
        });
        if (!active || controller.signal.aborted) return;

        setStatus('connected');
        onAuthorized(tokens);
      } catch (err) {
        if (!active || controller.signal.aborted) return;
        if (err instanceof LumoAuthApprovalDeniedError) {
          setStatus('denied');
        } else if (err instanceof LumoAuthApprovalTimeoutError) {
          setStatus('expired');
        } else {
          setStatus('error');
          setErrorMessage(err instanceof Error ? err.message : String(err));
        }
      } finally {
        runtime.setPollObserver(null);
      }
    }

    // A task later, so that the first of the two mounts that React StrictMode makes in
    // development is already cancelled and only one code is requested.
    const start = window.setTimeout(() => void runDeviceFlow(), 0);
    return () => {
      window.clearTimeout(start);
      active = false;
      controller.abort();
      runtime.setPollObserver(null);
    };
  }, [runtime, attemptSeed, onAuthorized]);

  const restart = () => setAttemptSeed((n) => n + 1);

  const copyCode = async () => {
    if (!authData) return;
    await navigator.clipboard?.writeText(authData.userCode);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  const displayAddress = authData?.verificationUri.replace(/^https?:\/\//, '') ?? '';

  return (
    <section className="stack-md" aria-label="Sign in on your TV">
      {remoteLogoutMessage && (
        <div className="callout callout-err row-between" role="alert">
          <div className="row-wrap">
            <ShieldAlert size={20} aria-hidden="true" />
            <div>
              <strong>Signed out remotely</strong> — {remoteLogoutMessage}
            </div>
          </div>
          <button type="button" className="btn btn-sm btn-ghost" onClick={onDismissLogoutBanner}>
            Dismiss
          </button>
        </div>
      )}

      <div className="card">
        <div className="card-header">
          <div className="row-wrap">
            <MonitorSmartphone size={18} aria-hidden="true" />
            <strong>Activate {deviceName}</strong>
          </div>
          <span className="badge">RFC 8628 Device Grant</span>
        </div>

        {shownStatus === 'loading' && (
          <div className="card-body stack-md" style={{ textAlign: 'center', padding: '3rem 1.5rem' }}>
            <h1 style={{ margin: 0, fontSize: '1.75rem' }}>Requesting a pairing code&hellip;</h1>
            <p className="muted" style={{ margin: 0 }}>
              Calling <code>POST /oauth/device_authorization</code> with your public TV client ID.
            </p>
          </div>
        )}

        {shownStatus === 'connected' && (
          <div className="card-body stack-md" style={{ textAlign: 'center', padding: '3rem 1.5rem' }}>
            <div style={{ margin: '0 auto', color: 'var(--ok-fg)' }}>
              <Check size={42} aria-hidden="true" />
            </div>
            <h1 style={{ margin: 0, fontSize: '1.8rem' }}>Connected</h1>
            <p className="muted" style={{ margin: 0 }}>
              You are signed in on {deviceName}. Loading your household profiles&hellip;
            </p>
          </div>
        )}

        {(shownStatus === 'denied' || shownStatus === 'expired' || shownStatus === 'error') && (
          <div className="card-body stack-md" style={{ textAlign: 'center', padding: '3rem 1.5rem' }}>
            <div style={{ margin: '0 auto', color: 'var(--err-fg)' }}>
              <X size={42} aria-hidden="true" />
            </div>
            <h1 style={{ margin: 0, fontSize: '1.75rem' }}>
              {shownStatus === 'denied'
                ? 'The request was denied'
                : shownStatus === 'expired'
                  ? 'The code expired'
                  : 'Could not start device sign-in'}
            </h1>
            <p className="muted" style={{ margin: '0 auto', maxWidth: 520 }}>
              {shownStatus === 'denied'
                ? `Nobody is signed in on ${deviceName}.`
                : shownStatus === 'expired'
                  ? 'A device code works for a short time only. Request a fresh code to continue.'
                  : errorMessage ||
                    'Verify that your LumoAuth client allows the device_code grant and includes this browser origin in allowedOrigins.'}
            </p>
            <div className="row-wrap" style={{ justifyContent: 'center' }}>
              <button type="button" className="btn btn-primary" onClick={restart}>
                <RotateCw size={16} aria-hidden="true" />
                Get a new code
              </button>
              <a
                href={`${portalBase}/applications`}
                target="_blank"
                rel="noreferrer"
                className="btn"
              >
                Check TV application in portal
              </a>
            </div>
          </div>
        )}

        {(shownStatus === 'waiting' || shownStatus === 'slow_down') && authData && (
          <div className="device-stage">
            <div className="stack-lg">
              <div className="stack-sm">
                <span className="badge" style={{ width: 'fit-content' }}>
                  <Smartphone size={13} aria-hidden="true" />
                  No TV keyboard needed
                </span>
                <h1 style={{ margin: 0, fontSize: 'clamp(1.7rem, 3vw, 2.35rem)', lineHeight: 1.15 }}>
                  Sign in on your phone to start watching
                </h1>
                <p className="muted" style={{ margin: 0, fontSize: '1.05rem', lineHeight: 1.5 }}>
                  1. Open <strong style={{ color: 'var(--text)' }}>{displayAddress}</strong> on your
                  phone or laptop.
                  <br />
                  2. Enter this code and sign in with your account.
                </p>
              </div>

              <div className="row-wrap">
                <output aria-label="Device activation code" className="user-code-display">
                  {authData.userCode}
                </output>
                <button
                  type="button"
                  className="btn"
                  onClick={copyCode}
                  aria-label="Copy the user code"
                >
                  {copied ? <Check size={17} aria-hidden="true" /> : <Copy size={17} aria-hidden="true" />}
                  {copied ? 'Copied' : 'Copy code'}
                </button>
              </div>

              <div className="row-wrap">
                <a
                  href={authData.verificationUriComplete || authData.verificationUri}
                  target="_blank"
                  rel="noreferrer"
                  className="btn btn-primary"
                >
                  <ExternalLink size={16} aria-hidden="true" />
                  Open phone activation page
                </a>
                <button type="button" className="btn" onClick={restart}>
                  <RotateCw size={15} aria-hidden="true" />
                  New code
                </button>
              </div>

              <div className="callout row-between" role="status" aria-live="polite">
                <div className="row-wrap">
                  <span className="pulse-dot" aria-hidden="true" />
                  <span>
                    {shownStatus === 'slow_down'
                      ? `Received slow_down from LumoAuth. Polling every ${pollInterval}s now.`
                      : `Waiting for approval (polling every ${pollInterval}s, attempts: ${pollCount}).`}
                  </span>
                </div>
                {countdown && (
                  <span className="badge" style={{ fontFamily: 'var(--mono)' }}>
                    Expires in {countdown.text}
                  </span>
                )}
              </div>
            </div>

            <div className="stack-md" style={{ textAlign: 'center' }}>
              {qrDataUrl && (
                <div className="qr-frame">
                  <img
                    src={qrDataUrl}
                    width={210}
                    height={210}
                    alt={`QR code opening ${authData.verificationUriComplete || authData.verificationUri}`}
                  />
                </div>
              )}
              <div className="stack-sm">
                <strong style={{ fontSize: '0.95rem' }}>Scan with your phone camera</strong>
                <p className="muted" style={{ margin: 0, fontSize: '0.82rem' }}>
                  Encodes <code>verification_uri_complete</code> so the code is filled in
                  automatically on LumoAuth&apos;s hosted activation page.
                </p>
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
