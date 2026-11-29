import { redirect } from 'next/navigation';
import { auth } from '@lumoauth/nextjs/server';
import { ConfigCheck } from '@/components/ConfigCheck';
import { PrivacyConsole } from '@/components/PrivacyConsole';
import { getConfigStatus } from '@/lib/config';

export const dynamic = 'force-dynamic';

export default async function PrivacyPage() {
  const status = getConfigStatus();
  if (!status.ready) {
    return <ConfigCheck status={status} />;
  }

  const session = await auth();
  if (!session.isSignedIn) {
    redirect('/api/auth/login?return_to=%2Fprivacy');
  }

  return <PrivacyConsole />;
}
