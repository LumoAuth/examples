// The app: sign in through the hosted page, and a link that adds a passkey.
import { SignedIn, SignedOut, SignOutButton, useAuth, useUser } from '@lumoauth/react';

export default function App() {
  const user = useUser();
  const { signInWithRedirect, config } = useAuth();
  return (
    <main>
      <h1>Passkeys</h1>
      <SignedOut>
        {/* The hosted page runs WebAuthn. The app has no passkey code. */}
        <button type="button" onClick={() => signInWithRedirect()}>Sign in</button>
      </SignedOut>
      <SignedIn>
        <p>{user ? `Signed in as ${user.email}` : 'Loading the profile…'}</p>
        {/* A passkey belongs to the domain where it is created. The account page
            of LumoAuth creates it on the domain of the sign-in page. */}
        <p>
          Sign in faster next time:{' '}
          <a href={`${config.domain}/account/security`} target="_blank" rel="noreferrer">add a passkey</a>
        </p>
        <SignOutButton />
      </SignedIn>
    </main>
  );
}
