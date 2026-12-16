import { auth } from '@lumoauth/nextjs/server';
import { ConfigCheck } from '@/components/ConfigCheck';
import { PortalWorkspace } from '@/components/PortalWorkspace';
import { SignIn } from '@/components/SignIn';
import { getConfigStatus, getLumoConfig } from '@/lib/config';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const status = getConfigStatus();
  if (!status.ready) return <ConfigCheck status={status} />;
  const session = await auth(getLumoConfig());
  if (!session.isSignedIn) return <SignIn region={status.region} />;
  return <PortalWorkspace region={status.region} orgId={status.orgId} />;
}
