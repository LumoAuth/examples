// The console of the privacy officer. The Records API checks the permission of
// the person on every call; this route adds nothing when it refuses.
import { callRecordsApi, refuseOtherSites } from '@/lib/server-session';
import { listWebhookAlerts } from '@/lib/webhook-store';

export async function GET(request: Request): Promise<Response> {
  const answer = await callRecordsApi(request, '/api/privacy/audit');
  if (answer.status !== 200) return Response.json(answer.body, { status: answer.status });
  return Response.json({
    ...answer.body,
    webhook_alerts: listWebhookAlerts(),
    claims: answer.claims,
  });
}

export async function POST(request: Request): Promise<Response> {
  const refused = refuseOtherSites(request);
  if (refused) return refused;
  const input = (await request.json().catch(() => ({}))) as Record<string, string | undefined>;
  const patient = `/api/gdpr/patients/${encodeURIComponent(input.patient_id ?? '')}`;

  const calls: Record<string, [string, Record<string, unknown>]> = {
    propose_policy: ['/api/policies/propose', { prompt: input.prompt ?? '' }],
    apply_policy: ['/api/policies/apply', { draft_id: input.draft_id ?? '' }],
    gdpr_export: [`${patient}/export`, {}],
    gdpr_erase: [`${patient}/erase`, { reason: input.reason }],
  };
  const call = Object.hasOwn(calls, input.action ?? '') ? calls[input.action ?? ''] : undefined;
  if (!call) return Response.json({ error: 'unknown_action' }, { status: 400 });
  const answer = await callRecordsApi(request, call[0], { body: call[1] });
  return Response.json({ ...answer.body, claims: answer.claims }, { status: answer.status });
}
