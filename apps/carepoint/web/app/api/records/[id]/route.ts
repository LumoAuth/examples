import { callRecordsApi, refuseOtherSites } from '@/lib/server-session';

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: Context): Promise<Response> {
  const path = `/api/records/${encodeURIComponent((await context.params).id)}`;
  const [me, record] = await Promise.all([
    callRecordsApi(request, '/api/me', { purpose: 'break_glass' }),
    callRecordsApi(request, path),
  ]);
  return Response.json(
    { ...record.body, stepUp: me.body.step_up ?? null, claims: record.claims },
    { status: record.status },
  );
}

/** Adds a progress note. */
export async function POST(request: Request, context: Context): Promise<Response> {
  const refused = refuseOtherSites(request);
  if (refused) return refused;
  const { body } = (await request.json().catch(() => ({}))) as { body?: string };
  const path = `/api/records/${encodeURIComponent((await context.params).id)}/notes`;
  const answer = await callRecordsApi(request, path, { body: { body: body ?? '' } });
  return Response.json({ ...answer.body, claims: answer.claims }, { status: answer.status });
}
