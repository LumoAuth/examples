import { Link } from 'react-router-dom';
import { SignedIn, SignedOut, SignInButton, UserButton } from '@lumoauth/react';

export default function Header() {
  return (
    <header
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '1rem 1.5rem',
        borderBottom: '1px solid #e5e7eb',
      }}
    >
      <nav style={{ display: 'flex', alignItems: 'center', gap: '1.25rem' }}>
        <Link to="/" style={{ fontWeight: 600, textDecoration: 'none', color: 'inherit' }}>
          LumoAuth Starter
        </Link>
        <SignedIn>
          <Link to="/dashboard">Dashboard</Link>
        </SignedIn>
      </nav>

      <div>
        <SignedOut>
          <SignInButton />
        </SignedOut>
        <SignedIn>
          <UserButton showName afterSignOutUrl="/" />
        </SignedIn>
      </div>
    </header>
  );
}
