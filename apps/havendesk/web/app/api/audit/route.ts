// Returns Haven's LumoAuth audit timeline (optionally filtered by W3C traceId)
// alongside recent webhook deliveries captured by /api/webhooks/lumoauth.
import { NextResponse } from 'next/server';
import { auth } from '@lumoauth/nextjs/server';
import { lumoAdminFetch } from '@/lib/lumo';
import { listWebhookEvents } from '@/lib/webhook-store';

export async function GET(request: Request) {
  const session = await auth();
  if (!session.isSignedIn) {
    return NextResponse.json({ error: 'Sign in first to inspect the audit timeline.' }, { status: 401 });
  }

  const agentId = process.env.AGENT_CLIENT_ID;
  if (!agentId) {
    return NextResponse.json({ error: 'AGENT_CLIENT_ID is not configured.' }, { status: 500 });
  }

  const { searchParams } = new URL(request.url);
  const traceId = searchParams.get('traceId')?.trim();
  const params = new URLSearchParams({ actorId: agentId, limit: '30' });
  if (traceId) params.set('traceId', traceId);

  const auditResult = await lumoAdminFetch<{ data?: unknown[] }>(`/admin/audit-logs?${params.toString()}`);
  if (!auditResult.ok) {
    return NextResponse.json(auditResult.data, { status: auditResult.status });
  }

  return NextResponse.json({
    events: auditResult.data?.data ?? [],
    webhooks: listWebhookEvents(),
  });
}
