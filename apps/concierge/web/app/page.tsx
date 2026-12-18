import { auth, currentUser } from '@lumoauth/nextjs/server';
import { ConfigGuard } from '@/components/config-guard';
import { ConciergeShell } from '@/components/concierge-shell';
import { decodeClaims } from '@/lib/claims';
import { getConfigStatus } from '@/lib/config';
import { accountUrls } from '@/lib/lumo';

export const dynamic = 'force-dynamic';

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ sign_in_error?: string }>;
}) {
  const status = getConfigStatus();
  if (!status.ready) return <ConfigGuard status={status} />;

  const session = await auth();
  const user = session.isSignedIn ? await currentUser() : null;
  // A refused or failed sign-in comes back with a fixed code, never with text from LumoAuth.
  const { sign_in_error: signInError } = await searchParams;

  return (
    <ConciergeShell
      user={user ? { name: String(user.name ?? 'Traveler'), email: String(user.email ?? '') } : null}
      signInClaims={user ? decodeClaims(session.getToken()) : undefined}
      signInError={signInError}
      urls={accountUrls()}
    />
  );
}
