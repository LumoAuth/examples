import { getConfigStatus } from '@/lib/config';
import { loadWikiStatus } from '@/lib/status';

export const dynamic = 'force-dynamic';

export async function GET(): Promise<Response> {
  const cfg = getConfigStatus();
  if (!cfg.ready) {
    return Response.json({ error: 'not_configured', missing: cfg.missing }, { status: 503 });
  }
  return Response.json(await loadWikiStatus(cfg), { headers: { 'Cache-Control': 'no-store' } });
}
