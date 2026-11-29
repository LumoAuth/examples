// Publishes an accepted copilot draft to the Ticketing MCP server through
// Haven using the representative's delegated token.
import { NextResponse } from 'next/server';
import { auth } from '@lumoauth/nextjs/server';
import { havenAgentUrl } from '@/lib/lumo';

export async function POST(request: Request) {
  const session = await auth();
  const token = session.getToken();
  if (!session.isSignedIn || !token) {
    return NextResponse.json({ error: 'Sign in first to post a reply.' }, { status: 401 });
  }

  const body = (await request.json().catch(() => ({}))) as {
    ticketId?: string;
    replyBody?: string;
  };
  if (!body.ticketId || !body.replyBody?.trim()) {
    return NextResponse.json({ error: 'ticketId and replyBody are required.' }, { status: 400 });
  }

  const upstream = await fetch(`${havenAgentUrl()}/runs/reply`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ticket_id: body.ticketId,
      body: body.replyBody,
      user_access_token: token,
      session_id: session.userId ?? 'rep-session',
    }),
  });

  const data = await upstream.json().catch(() => ({ detail: 'Agent service returned invalid JSON.' }));
  return NextResponse.json(data, { status: upstream.status });
}
