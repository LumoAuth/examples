// The home page, a server component. auth() reads the session cookie with
// no network call, so the page is correct in the first HTML that is sent.
import { auth, currentUser } from '@lumoauth/nextjs/server';

export default async function Home() {
  const { isSignedIn } = await auth();
  if (!isSignedIn) {
    return (
      <main>
        <p>Nobody is signed in.</p>
        <a href="/api/auth/login">Sign in</a>
      </main>
    );
  }

  // currentUser() asks the UserInfo endpoint, with the token of the session.
  const user = await currentUser();
  return (
    <main>
      <p>Signed in as {user?.email}.</p>
      <p>
        <a href="/dashboard">Dashboard</a> · <a href="/account">Account</a> · <a href="/api/auth/logout">Sign out</a>
      </p>
    </main>
  );
}
