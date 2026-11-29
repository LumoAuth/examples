// Starts a Haven LangGraph refund run. Refunds under $100 use the auto-approve
// rule (`billing_refund` / `write`); refunds of $100 or more pause in LangGraph
// and create a JIT approval request (plus optional phone push).
import { NextResponse } from 'next/server';
import { auth, currentUser } from '@lumoauth/nextjs/server';
import { havenAgentUrl } from '@/lib/lumo';

export async function POST(request: Request) {
  const session = await auth();
  const token = session.getToken();
  if (!session.isSignedIn || !token) {
    return NextResponse.json({ error: 'Sign in first to request a refund.' }, { status: 401 });
  }

  const user = await currentUser();
  const body = (await request.json().catch(() => ({}))) as {
    ticketId?: string;
    invoiceId?: string;
    amountUsd?: number;
    reason?: string;
    usePush?: boolean;
  };
  if (!body.ticketId || !body.invoiceId || !body.amountUsd || body.amountUsd <= 0) {
    return NextResponse.json(
      { error: 'ticketId, invoiceId, and a positive amountUsd are required.' },
      { status: 400 },
    );
  }

  const upstream = await fetch(`${havenAgentUrl()}/runs/refund`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ticket_id: body.ticketId,
      invoice_id: body.invoiceId,
      amount_usd: body.amountUsd,
      reason: body.reason?.trim() || `Support refund for ${body.ticketId}`,
      rep_email: user?.email ?? process.env.APPROVER_EMAIL ?? '',
      user_access_token: token,
      session_id: session.userId ?? 'rep-session',
      use_push: Boolean(body.usePush),
    }),
  });

  const data = await upstream.json().catch(() => ({ detail: 'Agent service returned invalid JSON.' }));
  return NextResponse.json(data, { status: upstream.status });
}
