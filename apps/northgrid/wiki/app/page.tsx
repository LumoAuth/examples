import { ConfigCheck } from '@/components/ConfigCheck';
import { WikiApp } from '@/components/WikiApp';
import { getConfigStatus } from '@/lib/config';
import { loadWikiStatus } from '@/lib/status';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const config = getConfigStatus();
  if (!config.ready) {
    return <ConfigCheck config={config} />;
  }
  return <WikiApp initialStatus={await loadWikiStatus(config)} />;
}
