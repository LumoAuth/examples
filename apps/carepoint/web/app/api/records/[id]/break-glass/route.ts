// Asks the Records API for an override, and passes its RFC 9470 challenge on.
import { callRecordsApi, refuseOtherSites } from '@/lib/server-session';

type Context = { params: Promise<{ id: string }> };

function parseChallenge(header: string | null): Record<string, string> {
  return Object.fromEntries(
    [...(header ?? '').matchAll(/(\w+)="([^"]*)"/g)].map((match) => [match[1], match[2]]),
  );
}

export async function POST(request: Request, context: Context): Promise<Response> {
  const refused = refuseOtherSites(request);
  if (refused) return refused;
  const input = (await request.json().catch(() => ({}))) as { reason?: string; urgency?: string };
  const path = `/api/records/${encodeURIComponent((await context.params).id)}/break-glass`;
  const answer = await callRecordsApi(request, path, {
    purpose: 'break_glass',
    body: { reason: input.reason ?? '', urgency: input.urgency },
  });
  const challenge = answer.headers.get('www-authenticate');
  return Response.json(
    {
      ...answer.body,
      ...(challenge ? { challenge: parseChallenge(challenge), wwwAuthenticate: challenge } : {}),
      claims: answer.claims,
    },
    { status: answer.status, headers: challenge ? { 'WWW-Authenticate': challenge } : {} },
  );
}
