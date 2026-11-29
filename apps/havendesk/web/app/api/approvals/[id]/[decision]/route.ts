// Sends an approver's decision (`approve` or `deny`) to LumoAuth using the
// signed-in person's bearer token, then optionally resumes Haven's paused
// LangGraph thread with the outcome.
import { NextResponse } from 'next/server';
import { auth } from '@lumoauth/nextjs/server';
import { havenAgentUrl, lumoUserFetch } from '@/lib/lumo';

type Context = { params: Promise<{ id: string; decision: string }> };

export async function POST(request: Request, context: Context) {
  const session = await auth();
  const token = session.getToken();
  if (!session.isSignedIn || !token) {
    return NextResponse.json({ error: 'Sign in first to decide approvals.' }, { status: 401 });
  }

  const { id, decision } = await context.params;
  if (decision !== 'approve' && decision !== 'deny') {
    return NextResponse.json({ error: 'Decision must be approve or deny.' }, { status: 404 });
  }

  const body = (await request.json().catch(() => ({}))) as {
    note?: string;
    threadId?: string;
  };
  const note = body.note?.trim() || undefined;
  const payload = decision === 'approve' ? { notes: note } : { reason: note };

  const lumoResult = await lumoUserFetch<Record<string, unknown>>(
    token,
    `/jit/${decision}/${encodeURIComponent(id)}`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  );

  if (!lumoResult.ok) {
    return NextResponse.json(lumoResult.data, { status: lumoResult.status });
  }

  let agentResume: Record<string, unknown> | null = null;
  if (body.threadId) {
    const resumeStatus = decision === 'approve' ? 'approved' : 'denied';
    const resumed = await fetch(`${havenAgentUrl()}/runs/refund/resume`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        thread_id: body.threadId,
        request_id: id,
        decision_status: resumeStatus,
      }),
    });
    agentResume = (await resumed.json().catch(() => null)) as Record<string, unknown> | null;
  }

  return NextResponse.json({
    decision: lumoResult.data,
    agent: agentResume,
  });
}
