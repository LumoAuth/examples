import { Protect, useAuth, useUser } from '@lumoauth/react';

export default function Dashboard() {
  const user = useUser();
  const { signOut } = useAuth();

  return (
    <main style={{ maxWidth: 640, margin: '3rem auto', padding: '0 1.5rem' }}>
      <h1>Dashboard</h1>
      {user ? (
        <dl>
          <dt>Name</dt>
          <dd>{user.displayName}</dd>
          <dt>Email</dt>
          <dd>{user.email}</dd>
        </dl>
      ) : (
        <p>Loading your profile…</p>
      )}

      <section style={{ marginTop: '2rem' }}>
        <h2>Protected section</h2>
        <Protect
          permission="documents.edit"
          fallback={
            <p>
              You do not hold the <code>documents.edit</code> permission.
            </p>
          }
        >
          <p>
            You hold the <code>documents.edit</code> permission.
          </p>
        </Protect>
      </section>

      <button
        type="button"
        style={{ marginTop: '1.5rem' }}
        onClick={() => signOut({ afterSignOutUrl: '/' })}
      >
        Sign out
      </button>
    </main>
  );
}
