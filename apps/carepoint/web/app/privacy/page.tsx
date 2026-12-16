import { redirect } from 'next/navigation';
import { auth } from '@lumoauth/nextjs/server';
import { ConfigCheck } from '@/components/ConfigCheck';
import { PrivacyConsole } from '@/components/PrivacyConsole';
import { getCarepointConfig, getConfigStatus, getLumoConfig } from '@/lib/config';

export const dynamic = 'force-dynamic';

export default async function PrivacyPage() {
  const status = getConfigStatus();
  if (!status.ready) return <ConfigCheck status={status} />;
  const session = await auth(getLumoConfig());
  if (!session.isSignedIn) redirect('/api/auth/login?return_to=%2Fprivacy');
  return (
    <PrivacyConsole
      region={status.region}
      portalBase={`${getCarepointConfig().baseUrl}/orgs/${status.orgId}/portal`}
    />
  );
}
