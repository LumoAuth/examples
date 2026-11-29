import { redirect } from 'next/navigation';
import { auth } from '@lumoauth/nextjs/server';
import { ConfigCheck } from '@/components/ConfigCheck';
import { RecordDetailView } from '@/components/RecordDetailView';
import { getConfigStatus } from '@/lib/config';

export const dynamic = 'force-dynamic';

export default async function PatientRecordPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ network_zone?: string; stepped_up?: string }>;
}) {
  const status = getConfigStatus();
  if (!status.ready) {
    return <ConfigCheck status={status} />;
  }

  const { id } = await params;
  const query = await searchParams;
  const session = await auth();
  if (!session.isSignedIn) {
    redirect(`/api/auth/login?return_to=${encodeURIComponent(`/records/${id}`)}`);
  }

  const initialZone = query.network_zone === 'external' ? 'external' : 'hospital';
  const steppedUp = query.stepped_up === '1';

  return (
    <RecordDetailView
      recordId={id}
      initialZone={initialZone}
      steppedUp={steppedUp}
      orgId={status.orgId}
    />
  );
}
