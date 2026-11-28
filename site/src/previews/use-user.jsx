import { useUser, useSession } from '@lumoauth/react';

export default function GreetingDemo() {
  const user = useUser();
  const { isLoaded, isActive } = useSession();

  if (!isLoaded) return <p>Loading…</p>;
  if (!isActive || !user) return <p>Nobody is signed in.</p>;

  return (
    <div>
      <p>
        Hello, <strong>{user.firstName ?? user.displayName}</strong>.
      </p>
      <p>
        {user.email} · roles: {user.roles.join(', ') || 'none'}
      </p>
    </div>
  );
}
