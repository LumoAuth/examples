import { SignInButton, SignUpButton, SignOutButton } from '@lumoauth/react';

export default function ButtonsDemo() {
  return (
    <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
      <SignInButton className="button button--primary" />
      <SignUpButton className="button button--outline button--primary" />
      <SignOutButton>
        <span className="button button--link">Sign out of Acme</span>
      </SignOutButton>
    </div>
  );
}
