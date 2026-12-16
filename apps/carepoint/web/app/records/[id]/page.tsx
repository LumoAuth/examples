import { redirect } from 'next/navigation';
import { auth } from '@lumoauth/nextjs/server';
import { ConfigCheck } from '@/components/ConfigCheck';
import { RecordDetailView } from '@/components/RecordDetailView';
import { getConfigStatus, getLumoConfig } from '@/lib/config';

export const dynamic = 'force-dynamic';

export default async function PatientRecordPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ view?: string; elevated?: string }>;
}) {
  const status = getConfigStatus();
  if (!status.ready) return <ConfigCheck status={status} />;
  const { id } = await params;
  const { view, elevated } = await searchParams;
  const session = await auth(getLumoConfig());
  if (!session.isSignedIn) {
    redirect(
      `/api/auth/login?return_to=${encodeURIComponent(`/records/${encodeURIComponent(id)}`)}`,
    );
  }
  return (
    <RecordDetailView
      recordId={id}
      initialOutside={view === 'outside'}
      elevated={typeof elevated === 'string' ? elevated : null}
      orgId={status.orgId}
    />
  );
}
