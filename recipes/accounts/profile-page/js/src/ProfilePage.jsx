// The profile page of the app. A signed-out visitor goes to sign-in at
// once. A signed-in person sees their account twice: in the layout of the
// app, from useUser(), and in the UserProfile card of the SDK.
import { RedirectToSignIn, SignedIn, SignedOut, UserAvatar, UserProfile, useSession, useUser } from '@lumoauth/react';

// The roles claim holds identifiers such as ROLE_TENANT_ROLE_SUPPORT-AGENT.
// The part after this prefix is the slug of the role, in capitals.
const rolePrefix = 'ROLE_TENANT_ROLE_';

export default function ProfilePage() {
  const { isLoaded } = useSession();
  if (!isLoaded) return <p>Loading…</p>;

  return (
    <main>
      <SignedOut>
        {/* Starts the hosted sign-in as soon as it renders. */}
        <RedirectToSignIn />
      </SignedOut>
      <SignedIn>
        <Profile />
      </SignedIn>
    </main>
  );
}

function Profile() {
  // useUser() holds the UserInfo response of the signed-in person. It is
  // null for a moment after sign-in, while the SDK reads that response.
  const user = useUser();
  if (!user) return <p>Loading…</p>;

  const roles = user.roles
    .filter((role) => role.startsWith(rolePrefix))
    .map((role) => role.slice(rolePrefix.length).toLowerCase());

  return (
    <>
      <header style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <UserAvatar size={48} />
        <h1>{user.displayName}</h1>
      </header>
      <dl>
        <dt>Email</dt>
        <dd>
          {user.email} ({user.emailVerified ? 'verified' : 'not verified'})
        </dd>
        <dt>Roles</dt>
        {/* Empty until the application sends the roles claim: see the page. */}
        <dd>{roles.join(', ') || 'none'}</dd>
      </dl>

      <h2>Account card</h2>
      {/* Read-only. Its Sign out button ends the session at LumoAuth too. */}
      <UserProfile afterSignOutUrl="/" />
    </>
  );
}
