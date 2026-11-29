import * as React from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Lock,
  RefreshCw,
  ShieldCheck,
  Tv,
  Users,
} from 'lucide-react';
import type { HouseholdInfo, HouseholdProfile, ViewerInfo } from '../lib/api';

interface ProfilePickerProps {
  viewer: ViewerInfo;
  household: HouseholdInfo;
  profiles: HouseholdProfile[];
  loading: boolean;
  deniedBanner: string | null;
  portalBase: string;
  accountSessionsUrl: string;
  onSelectProfile: (profile: HouseholdProfile) => void;
  onRefreshProfiles: () => void;
  onOpenDevices: () => void;
}

/**
 * 10-foot "Who's watching?" household profile picker backed by LumoAuth Zanzibar
 * relationships (`household:northwind-home#member` and `profile:<id>#viewer`).
 * Supports arrow-key remote navigation across profile tiles.
 */
export function ProfilePicker({
  viewer,
  household,
  profiles,
  loading,
  deniedBanner,
  portalBase,
  accountSessionsUrl,
  onSelectProfile,
  onRefreshProfiles,
  onOpenDevices,
}: ProfilePickerProps) {
  const tileRefs = React.useRef<Array<HTMLButtonElement | null>>([]);
  const hasAnyAllowed = profiles.some((p) => p.allowed);

  const handleTileKeyDown = (index: number, e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      tileRefs.current[(index + 1) % profiles.length]?.focus();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      tileRefs.current[(index - 1 + profiles.length) % profiles.length]?.focus();
    }
  };

  return (
    <section className="stack-lg" aria-label="Choose a household profile">
      <div className="card">
        <div className="card-body stack-md">
          <div className="row-between">
            <div className="stack-sm">
              <div className="row-wrap">
                <span className="badge badge-ok">
                  <ShieldCheck size={13} aria-hidden="true" />
                  {household.name} ({household.object})
                </span>
                <span className={`badge ${household.isOwner ? 'badge-ok' : ''}`}>
                  {household.isOwner
                    ? 'Household owner'
                    : household.isMember
                      ? 'Family member'
                      : 'No household relationship yet'}
                </span>
              </div>
              <h1 style={{ margin: 0, fontSize: 'clamp(1.65rem, 3vw, 2.25rem)' }}>
                Who&apos;s watching?
              </h1>
              <p className="muted" style={{ margin: 0 }}>
                Signed in as <strong style={{ color: 'var(--text)' }}>{viewer.name}</strong>
                {viewer.email ? ` (${viewer.email})` : ''}. Use arrow keys or click a profile to
                check <code>profile:&lt;id&gt;#viewer</code> in LumoAuth Zanzibar.
              </p>
            </div>

            <div className="row-wrap">
              <button type="button" className="btn btn-sm" onClick={onRefreshProfiles} disabled={loading}>
                <RefreshCw size={14} aria-hidden="true" />
                Re-check relationships
              </button>
              <button type="button" className="btn btn-sm" onClick={onOpenDevices}>
                <Tv size={14} aria-hidden="true" />
                Connected TVs
              </button>
              <a
                href={accountSessionsUrl}
                target="_blank"
                rel="noreferrer"
                className="btn btn-sm"
              >
                <ExternalLink size={14} aria-hidden="true" />
                Manage sessions
              </a>
            </div>
          </div>

          {deniedBanner && (
            <div className="callout callout-err" role="alert">
              <strong>Profile access denied by LumoAuth Zanzibar:</strong> {deniedBanner}
            </div>
          )}

          {!loading && profiles.length > 0 && !hasAnyAllowed && (
            <div className="callout callout-warn stack-sm">
              <strong>No Zanzibar household tuples matched user:{viewer.sub}</strong>
              <p style={{ margin: 0, fontSize: '0.88rem' }}>
                Add the <code>household</code> and <code>profile</code> namespaces and tuples from{' '}
                <code>seed/zanzibar-blueprint.json</code> in the portal, then click{' '}
                <strong>Re-check relationships</strong>.
              </p>
              <div className="row-wrap">
                <a
                  href={`${portalBase}/zanzibar/namespaces/create`}
                  target="_blank"
                  rel="noreferrer"
                  className="btn btn-sm"
                >
                  Create namespaces &rarr;
                </a>
                <a
                  href={`${portalBase}/zanzibar/tuples/create`}
                  target="_blank"
                  rel="noreferrer"
                  className="btn btn-sm"
                >
                  Add tuples &rarr;
                </a>
              </div>
            </div>
          )}

          <div className="profile-grid">
            {profiles.map((profile, idx) => (
              <button
                key={profile.id}
                ref={(el) => {
                  tileRefs.current[idx] = el;
                }}
                type="button"
                className={`profile-tile ${profile.allowed ? '' : 'locked'}`}
                onClick={() => onSelectProfile(profile)}
                onKeyDown={(e) => handleTileKeyDown(idx, e)}
              >
                <div className="row-between">
                  <div className="profile-avatar" style={{ background: profile.accent }}>
                    {profile.avatarInitials}
                  </div>
                  {profile.allowed ? (
                    <span className="badge badge-ok">
                      <CheckCircle2 size={13} aria-hidden="true" />
                      Allowed
                    </span>
                  ) : (
                    <span className="badge badge-err">
                      <Lock size={13} aria-hidden="true" />
                      Denied
                    </span>
                  )}
                </div>

                <div className="stack-sm">
                  <div>
                    <div style={{ fontSize: '1.2rem', fontWeight: 700 }}>{profile.name}</div>
                    <div className="muted" style={{ fontSize: '0.86rem' }}>
                      {profile.subtitle} &middot; {profile.maturity}
                    </div>
                  </div>
                  <div className="muted" style={{ fontSize: '0.78rem', lineHeight: 1.4 }}>
                    {profile.sharingModel}
                  </div>
                </div>

                <div className="row-between" style={{ fontSize: '0.76rem' }}>
                  <code>{profile.object}#viewer</code>
                  <span className="muted">
                    <Users size={12} style={{ verticalAlign: '-2px', marginRight: 4 }} aria-hidden="true" />
                    {profile.titleCount} titles
                  </span>
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
