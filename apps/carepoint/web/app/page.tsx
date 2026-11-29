import { auth } from '@lumoauth/nextjs/server';
import { ConfigCheck } from '@/components/ConfigCheck';
import { PortalWorkspace } from '@/components/PortalWorkspace';
import { getConfigStatus } from '@/lib/config';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const status = getConfigStatus();
  if (!status.ready) {
    return <ConfigCheck status={status} />;
  }

  const session = await auth();
  return (
    <PortalWorkspace
      isSignedIn={session.isSignedIn}
      region={status.region}
      orgId={status.orgId}
      lumoBaseUrl={status.baseUrl}
    />
  );
}
