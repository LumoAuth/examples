import { redirect } from 'next/navigation';
import { auth } from '@lumoauth/nextjs/server';
import { ConfigCheck } from '@/components/ConfigCheck';
import { RosterConsole } from '@/components/RosterConsole';
import { getConfigStatus, getLumoConfig } from '@/lib/config';

export const dynamic = 'force-dynamic';

export default async function RosterPage() {
  const status = getConfigStatus();
  if (!status.ready) return <ConfigCheck status={status} />;
  const session = await auth(getLumoConfig());
  if (!session.isSignedIn) redirect('/api/auth/login?return_to=%2Froster');
  return <RosterConsole region={status.region} orgId={status.orgId} />;
}
