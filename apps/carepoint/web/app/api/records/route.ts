import { callRecordsApi } from '@/lib/server-session';

export async function GET(request: Request): Promise<Response> {
  const [me, records] = await Promise.all([
    callRecordsApi(request, '/api/me'),
    callRecordsApi(request, '/api/records'),
  ]);
  const failed = [me, records].find((answer) => answer.status !== 200);
  if (failed) return Response.json(failed.body, { status: failed.status });
  return Response.json({ me: me.body, ...records.body, claims: records.claims });
}
