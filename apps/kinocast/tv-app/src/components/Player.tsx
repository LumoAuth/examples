import * as React from 'react';
import {
  ArrowLeft,
  ExternalLink,
  Pause,
  Play,
  Radio,
  RefreshCw,
  RotateCw,
  Tv,
} from 'lucide-react';
import type { CatalogTitle, HouseholdProfile, StreamSession } from '../lib/api';

interface PlayerProps {
  profile: HouseholdProfile;
  titles: CatalogTitle[];
  activeStream: StreamSession | null;
  sseConnected: boolean;
  rotationCount: number;
  rotating: boolean;
  rotationNote: string | null;
  accountSessionsUrl: string;
  onPlayTitle: (title: CatalogTitle) => void;
  onRotateRefreshToken: () => void;
  onBackToProfiles: () => void;
  onOpenDevices: () => void;
}

/**
 * 10-foot TV streaming player and profile catalog.
 * Demonstrates:
 *   - Protected playback backed by JWKS verification + Zanzibar profile checks
 *   - Live refresh-token rotation via `@lumoauth/client` `LumoAuthSession.refresh()`
 *   - Real-time SSE listener status ready for instant Back-Channel Logout sign-out
 */
export function Player({
  profile,
  titles,
  activeStream,
  sseConnected,
  rotationCount,
  rotating,
  rotationNote,
  accountSessionsUrl,
  onPlayTitle,
  onRotateRefreshToken,
  onBackToProfiles,
  onOpenDevices,
}: PlayerProps) {
  const [playing, setPlaying] = React.useState(true);
  const [elapsedSeconds, setElapsedSeconds] = React.useState(0);
  const totalPreviewSeconds = 90;

  React.useEffect(() => {
    setElapsedSeconds(0);
    setPlaying(true);
  }, [activeStream?.streamId]);

  React.useEffect(() => {
    if (!activeStream || !playing) return;
    const timer = window.setInterval(() => {
      setElapsedSeconds((prev) => (prev >= totalPreviewSeconds ? 0 : prev + 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [activeStream, playing]);

  const progressPct = Math.min(100, Math.round((elapsedSeconds / totalPreviewSeconds) * 100));
  const formatClock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

  return (
    <section className="stack-lg" aria-label="Kinocast Player">
      <div className="row-between">
        <div className="row-wrap">
          <button type="button" className="btn btn-sm" onClick={onBackToProfiles}>
            <ArrowLeft size={14} aria-hidden="true" />
            Switch profile
          </button>
          <span className="badge" style={{ borderColor: profile.accent }}>
            Watching as {profile.name} ({profile.maturity})
          </span>
          <span className={`badge ${sseConnected ? 'badge-ok' : 'badge-warn'}`}>
            <Radio size={12} aria-hidden="true" />
            {sseConnected ? 'Back-channel logout stream live' : 'Connecting logout stream...'}
          </span>
        </div>

        <div className="row-wrap">
          <button
            type="button"
            className="btn btn-sm"
            onClick={onRotateRefreshToken}
            disabled={rotating}
          >
            <RotateCw size={14} aria-hidden="true" />
            {rotating ? 'Rotating...' : `Rotate refresh token (${rotationCount})`}
          </button>
          <button type="button" className="btn btn-sm" onClick={onOpenDevices}>
            <Tv size={14} aria-hidden="true" />
            Devices
          </button>
          <a href={accountSessionsUrl} target="_blank" rel="noreferrer" className="btn btn-sm">
            <ExternalLink size={14} aria-hidden="true" />
            Account sessions
          </a>
        </div>
      </div>

      {rotationNote && (
        <div className="callout callout-ok" role="status">
          <RefreshCw size={14} style={{ verticalAlign: '-2px', marginRight: 6 }} aria-hidden="true" />
          {rotationNote}
        </div>
      )}

      {activeStream ? (
        <div
          className="player-screen"
          style={{ background: activeStream.title.backdrop }}
        >
          <div className="row-between">
            <div className="row-wrap">
              <span className="badge badge-ok">
                <span className="pulse-dot live" aria-hidden="true" />
                Streaming {activeStream.title.resolution}
              </span>
              <span className="badge">{activeStream.audio}</span>
              <span className="badge">{activeStream.bitrateMbps} Mbps</span>
            </div>
            <code style={{ background: 'rgba(4,7,14,0.55)' }}>{activeStream.streamId}</code>
          </div>

          <div className="stack-sm" style={{ maxWidth: 680 }}>
            <h1 style={{ margin: 0, fontSize: 'clamp(1.85rem, 3.5vw, 2.6rem)' }}>
              {activeStream.title.title}
            </h1>
            <p style={{ margin: 0, color: '#e2e8f0', fontSize: '1rem', lineHeight: 1.5 }}>
              {activeStream.title.synopsis}
            </p>
          </div>

          <div className="stack-sm">
            <div className="progress-track" aria-label="Playback progress">
              <div className="progress-fill" style={{ width: `${progressPct}%` }} />
            </div>
            <div className="row-between">
              <div className="row-wrap">
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => setPlaying((p) => !p)}
                >
                  {playing ? <Pause size={15} aria-hidden="true" /> : <Play size={15} aria-hidden="true" />}
                  {playing ? 'Pause' : 'Resume'}
                </button>
                {activeStream.chapters.map((chapter) => (
                  <button
                    key={chapter.label}
                    type="button"
                    className="btn btn-sm"
                    style={{ background: 'rgba(4, 7, 14, 0.52)' }}
                    onClick={() => setElapsedSeconds(chapter.atSeconds)}
                  >
                    {chapter.label}
                  </button>
                ))}
              </div>
              <span style={{ fontFamily: 'var(--mono)', fontSize: '0.85rem' }}>
                {formatClock(elapsedSeconds)} / {formatClock(totalPreviewSeconds)}
              </span>
            </div>
          </div>
        </div>
      ) : (
        <div className="card">
          <div className="card-body">
            <h2 style={{ margin: '0 0 0.4rem', fontSize: '1.3rem' }}>Pick a film below to start streaming</h2>
            <p className="muted" style={{ margin: 0 }}>
              Every playback request verifies the TV&apos;s JWT access token against LumoAuth&apos;s
              JWKS, confirms the session has not been revoked, and re-checks{' '}
              <code>{profile.object}#viewer</code>.
            </p>
          </div>
        </div>
      )}

      <div className="stack-sm">
        <div className="row-between">
          <h2 style={{ margin: 0, fontSize: '1.15rem' }}>{profile.name} catalog</h2>
          <span className="muted" style={{ fontSize: '0.85rem' }}>
            {titles.length} title{titles.length === 1 ? '' : 's'}
          </span>
        </div>

        <div className="catalog-grid">
          {titles.map((item) => {
            const isActive = activeStream?.title.id === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className={`title-card ${isActive ? 'active' : ''}`}
                onClick={() => onPlayTitle(item)}
              >
                <div className="title-banner" style={{ background: item.backdrop }}>
                  <span className="badge" style={{ background: 'rgba(4,7,14,0.65)' }}>
                    {item.resolution}
                  </span>
                  <span className="badge" style={{ background: 'rgba(4,7,14,0.65)' }}>
                    {item.duration}
                  </span>
                </div>
                <div className="stack-sm" style={{ padding: '1rem' }}>
                  <div className="row-between">
                    <strong style={{ fontSize: '1rem' }}>{item.title}</strong>
                    <span className="muted" style={{ fontSize: '0.8rem' }}>
                      {item.year} &middot; {item.rating}
                    </span>
                  </div>
                  <p className="muted" style={{ margin: 0, fontSize: '0.82rem', lineHeight: 1.45 }}>
                    {item.synopsis}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}
