// The app: sign in through the hosted page, and a link that adds the LumoAuth app.
import { SignedIn, SignedOut, SignOutButton, useAuth, useUser } from '@lumoauth/react';

export default function App() {
  const user = useUser();
  const { signInWithRedirect, config } = useAuth();
  return (
    <main>
      <h1>Push sign-in</h1>
      <SignedOut>
        {/* The hosted page sends the push and shows the number. The app has no push code. */}
        <button type="button" onClick={() => signInWithRedirect()}>Sign in</button>
      </SignedOut>
      <SignedIn>
        <p>{user ? `Signed in as ${user.email}` : 'Loading the profile…'}</p>
        {/* The phone is added on the account page of LumoAuth, which shows the QR code. */}
        <p>
          Approve sign-ins on your phone:{' '}
          <a href={`${config.domain}/account/security`} target="_blank" rel="noreferrer">add the LumoAuth app</a>
        </p>
        <SignOutButton />
      </SignedIn>
    </main>
  );
}
