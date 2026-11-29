// Starts a delegated Haven triage run for one ticket. Passes the signed-in
// representative's access token from the server session so Haven can exchange
// it via RFC 8693 (subject = rep, actor = Haven).
import { NextResponse } from 'next/server';
import { auth } from '@lumoauth/nextjs/server';
import { havenAgentUrl } from '@/lib/lumo';

export async function POST(request: Request) {
  const session = await auth();
  const token = session.getToken();
  if (!session.isSignedIn || !token) {
    return NextResponse.json({ error: 'Sign in first to run Haven.' }, { status: 401 });
  }

  const body = (await request.json().catch(() => ({}))) as {
    ticketId?: string;
    delegated?: boolean;
  };
  if (!body.ticketId) {
    return NextResponse.json({ error: 'ticketId is required.' }, { status: 400 });
  }

  const upstream = await fetch(`${havenAgentUrl()}/runs/triage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ticket_id: body.ticketId,
      user_access_token: body.delegated === false ? null : token,
      session_id: session.userId ?? 'rep-session',
    }),
  });

  const data = await upstream.json().catch(() => ({ detail: 'Agent service returned invalid JSON.' }));
  return NextResponse.json(data, { status: upstream.status });
}
