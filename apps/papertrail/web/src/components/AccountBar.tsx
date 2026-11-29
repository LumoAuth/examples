import { ExternalLink, Fingerprint, RefreshCw, Shield } from 'lucide-react';
import { UserButton, useAuth } from '@lumoauth/react';

interface AccountBarProps {
  orgId: string;
  onRefresh: () => void;
  refreshing: boolean;
  showHowThisWorks: boolean;
  onToggleHowThisWorks: () => void;
  stepCount: number;
}

const ACCOUNT_LINKS = [
  { path: '/account/security', label: 'Add passkey / Security', icon: Fingerprint },
  { path: '/account/sessions', label: 'Sessions', icon: Shield },
];

/**
 * Application header combining LumoAuth's `<UserButton />` with direct links
 * to LumoAuth's hosted account self-service pages (profile, passkeys, sessions).
 */
export function AccountBar({
  orgId,
  onRefresh,
  refreshing,
  showHowThisWorks,
  onToggleHowThisWorks,
  stepCount,
}: AccountBarProps) {
  const { config } = useAuth();
  const accountHost = config.domain.replace(/\/+$/, '');

  return (
    <header className="topbar">
      <div className="brand">
        <div className="brand-mark" aria-hidden="true">
          P
        </div>
        <div>
          <div className="brand-title">Papertrail</div>
          <div className="brand-sub">Northwind Labs · org: {orgId}</div>
        </div>
      </div>

      <div className="topbar-actions">
        <button type="button" className="btn btn-sm" onClick={onRefresh} disabled={refreshing}>
          <RefreshCw size={14} aria-hidden="true" />
          {refreshing ? 'Checking…' : 'Reload access'}
        </button>

        {ACCOUNT_LINKS.map(({ path, label, icon: Icon }) => (
          <a
            key={path}
            href={`${accountHost}${path}`}
            target="_blank"
            rel="noreferrer"
            className="btn btn-sm"
          >
            <Icon size={14} aria-hidden="true" />
            {label}
            <ExternalLink size={12} aria-hidden="true" />
          </a>
        ))}

        <button
          type="button"
          className={`btn btn-sm ${showHowThisWorks ? 'btn-primary' : ''}`}
          onClick={onToggleHowThisWorks}
        >
          How this works ({stepCount})
        </button>

        <UserButton showName afterSignOutUrl="/" />
      </div>
    </header>
  );
}
