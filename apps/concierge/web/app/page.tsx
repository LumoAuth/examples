import { auth, currentUser } from '@lumoauth/nextjs/server';
import { ConfigGuard } from '@/components/config-guard';
import { ConciergeShell } from '@/components/concierge-shell';
import { getConfigStatus } from '@/lib/config';
import { accountUrls } from '@/lib/lumo';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const status = getConfigStatus();
  if (!status.ready) {
    return <ConfigGuard status={status} />;
  }

  const session = await auth();
  const user = session.isSignedIn ? await currentUser() : null;
  const userToken = session.isSignedIn ? session.getToken() : null;

  return (
    <ConciergeShell
      signedIn={session.isSignedIn}
      user={{
        id: session.userId ?? '',
        name:
          (typeof user?.name === 'string' && user.name) ||
          (typeof user?.email === 'string' && user.email) ||
          'Traveler',
        email: (typeof user?.email === 'string' && user.email) || '',
      }}
      userToken={userToken}
      orgId={status.orgId}
      urls={accountUrls()}
    />
  );
}
