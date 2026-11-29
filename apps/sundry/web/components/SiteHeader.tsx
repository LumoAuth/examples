'use client';

import * as React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { LogOut, ShoppingBag, User } from 'lucide-react';
import { useAuth, useUser } from '@lumoauth/nextjs';
import { useShop } from '@/app/providers';

function AuthNavControls() {
  const { isSignedIn, isLoaded, signOut } = useAuth();
  const user = useUser();

  if (!isLoaded) {
    return <span className="sn-muted sn-small">Checking session...</span>;
  }

  if (isSignedIn) {
    return (
      <div className="sn-auth-bar">
        <Link href="/account" className="sn-user-chip">
          <User size={14} aria-hidden="true" />
          <span>{user?.email ?? 'Signed in'}</span>
        </Link>
        <button
          type="button"
          className="sn-btn sn-btn-ghost sn-btn-sm"
          onClick={() => signOut({ afterSignOutUrl: '/' })}
        >
          <LogOut size={14} aria-hidden="true" />
          Sign out
        </button>
      </div>
    );
  }

  return (
    <Link href="/checkout" className="sn-btn sn-btn-outline sn-btn-sm">
      Sign in / Checkout
    </Link>
  );
}

export function SiteHeader({ configured }: { configured: boolean }) {
  const pathname = usePathname();
  const { totalCount } = useShop();

  return (
    <header className="sn-header">
      <div className="sn-header-inner">
        <Link href="/" className="sn-logo">
          <span className="sn-brand-mark" aria-hidden="true">S</span>
          <span>
            <strong>Sundry</strong>
            <small>Kitchen Goods</small>
          </span>
        </Link>

        <nav className="sn-nav" aria-label="Primary">
          <Link href="/" className={pathname === '/' ? 'is-active' : ''}>
            Shop
          </Link>
          <Link href="/checkout" className={pathname === '/checkout' ? 'is-active' : ''}>
            <ShoppingBag size={14} aria-hidden="true" />
            Checkout
            {totalCount > 0 && <span className="sn-count-badge">{totalCount}</span>}
          </Link>
          <Link href="/account" className={pathname === '/account' ? 'is-active' : ''}>
            Account
          </Link>
        </nav>

        <div className="sn-header-right">
          {configured ? <AuthNavControls /> : <span className="sn-pill">Setup needed</span>}
        </div>
      </div>
    </header>
  );
}
