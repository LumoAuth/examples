import Link from 'next/link';
import { Activity, LogOut, Shield, Users } from 'lucide-react';
import type { ReactNode } from 'react';

const PAGES = [
  { href: '/', label: 'Patient records', Icon: Activity },
  { href: '/roster', label: 'Staff roster', Icon: Users },
  { href: '/privacy', label: 'Privacy console', Icon: Shield },
] as const;

export function AppHeader({
  title,
  region,
  current,
  signedIn = true,
  children,
}: {
  title: string;
  region: 'EU' | 'US';
  current: (typeof PAGES)[number]['href'];
  signedIn?: boolean;
  children?: ReactNode;
}) {
  return (
    <header className="cp-topbar">
      <div className="cp-brand">
        <span className="cp-brand-mark" aria-hidden="true">
          C
        </span>
        <div>
          <h1>{title}</h1>
          <span className="cp-muted cp-small">
            Northwind General Hospital &middot; LumoAuth region: <strong>{region}</strong>
          </span>
        </div>
      </div>
      <nav className="cp-nav" aria-label="Carepoint">
        {signedIn &&
          PAGES.map(({ href, label, Icon }) => (
            <Link
              key={href}
              href={href}
              className={`cp-nav-link ${href === current ? 'is-active' : ''}`}
            >
              <Icon size={15} aria-hidden="true" />
              {label}
            </Link>
          ))}
        {children}
        {signedIn && (
          <a href="/api/auth/logout" className="cp-btn">
            <LogOut size={14} aria-hidden="true" />
            Sign out
          </a>
        )}
      </nav>
    </header>
  );
}
