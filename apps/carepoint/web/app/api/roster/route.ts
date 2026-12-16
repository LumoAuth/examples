// The staff roster. Every change uses the token with the scope `abac:write`.
import { callRecordsApi, refuseOtherSites } from '@/lib/server-session';

export async function GET(request: Request): Promise<Response> {
  const answer = await callRecordsApi(request, '/api/roster', { purpose: 'roster' });
  return Response.json({ ...answer.body, claims: answer.claims }, { status: answer.status });
}

export async function POST(request: Request): Promise<Response> {
  const refused = refuseOtherSites(request);
  if (refused) return refused;
  const input = (await request.json().catch(() => ({}))) as { person?: string; on_shift?: boolean };
  const answer = input.person
    ? await callRecordsApi(request, `/api/roster/${encodeURIComponent(input.person)}/shift`, {
        purpose: 'roster',
        body: { on_shift: input.on_shift === true },
      })
    : await callRecordsApi(request, '/api/roster/store', { purpose: 'roster', body: {} });
  return Response.json({ ...answer.body, claims: answer.claims }, { status: answer.status });
}
