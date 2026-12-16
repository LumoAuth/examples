// The sign-in page: the card of the SDK with one social button, and a button of your own.
import { SignedIn, SignedOut, SignIn, SignOutButton, useAuth, useUser } from '@lumoauth/react';

// The provider that you turned on for the organization: google, or oidc for
// an OpenID Connect provider of your own. The card cannot read the list of
// providers, so it has no default.
const provider = import.meta.env.SOCIAL_PROVIDER;

export default function App() {
  const user = useUser();
  const { signInWithSocial } = useAuth();
  return (
    <main>
      <h1>Social sign-in buttons</h1>
      <SignedOut>
        {/* Each button of the card goes straight to its provider. A provider
            that is not turned on opens the hosted sign-in page instead. */}
        <SignIn socialProviders={[provider]} />

        {/* The same call from a button of your own. */}
        <p>
          <button type="button" onClick={() => signInWithSocial(provider)}>Continue with {provider}, from my own button</button>
        </p>
      </SignedOut>
      <SignedIn>
        <p>{user ? `Signed in as ${user.email}` : 'Loading the profile…'}</p>
        <SignOutButton />
      </SignedIn>
    </main>
  );
}
