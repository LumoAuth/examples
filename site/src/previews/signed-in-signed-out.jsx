import { SignedIn, SignedOut, SignInButton, UserButton } from '@lumoauth/react';

export default function SessionAwareHeaderDemo() {
  return (
    <header style={{ display: 'flex', alignItems: 'center', gap: 24 }}>
      <strong>Acme</strong>
      <SignedIn>
        <UserButton />
      </SignedIn>
      <SignedOut>
        <SignInButton className="button button--primary" />
      </SignedOut>
    </header>
  );
}
