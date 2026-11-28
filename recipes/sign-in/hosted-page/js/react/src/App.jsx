// The start page: a sign-in button, or the profile of the signed-in person.
import { useState } from 'react';
import { SignedIn, SignedOut, SignInButton, SignOutButton, useLumoAuth, useSession, useUser } from '@lumoauth/react';

export default function App() {
  return (
    <main>
      <h1>Sign in through the hosted page</h1>
      <SignedOut>
        <p>Nobody is signed in.</p>
        {/* Creates the PKCE verifier and sends the browser to the hosted page. */}
        <SignInButton />
      </SignedOut>
      <SignedIn>
        <Profile />
        <SignOutButton />
      </SignedIn>
    </main>
  );
}

function Profile() {
  const user = useUser();
  const { getToken } = useSession();
  const client = useLumoAuth();
  const [answer, setAnswer] = useState('');

  // getToken() returns the access token and renews it first when it is about
  // to expire. Send it to your own API in the same way.
  async function callApi() {
    const token = await getToken();
    const info = await client.auth.getUserInfo(token);
    setAnswer(`UserInfo with the access token: sub ${info.sub}`);
  }

  if (!user) return <p>Loading the profile…</p>;
  return (
    <>
      <p>Signed in as {user.email}</p>
      <p>Name: {user.displayName}</p>
      <button type="button" onClick={callApi}>Call the API</button>
      <p>{answer}</p>
    </>
  );
}
