import { SignInButton, SignUpButton, SignOutButton } from '@lumoauth/react';

export default function ButtonsDemo() {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
      <SignInButton className="button button--primary" />
      <SignUpButton className="button button--secondary" />
      <SignOutButton>
        <a href="#sign-out">Sign out of Acme</a>
      </SignOutButton>
    </div>
  );
}
