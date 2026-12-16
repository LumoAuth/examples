// Sends the decision of a support lead to LumoAuth with the lead's own access token,
// then tells Haven to look at it. Nobody decides a refund that they asked for.
import { NextResponse } from 'next/server';
import { callHaven } from '@/lib/haven';
import { lumoUserFetch } from '@/lib/lumo';
import { requireStaff } from '@/lib/staff';

type Context = { params: Promise<{ id: string; decision: string }> };

export async function POST(request: Request, context: Context) {
  const staff = await requireStaff(request, 'jit.approve', 'Only a support lead can decide refund requests.');
  if (staff instanceof NextResponse) return staff;

  const { id, decision } = await context.params;
  if (decision !== 'approve' && decision !== 'deny') {
    return NextResponse.json({ error: 'The decision must be approve or deny.' }, { status: 404 });
  }

  if (decision === 'approve') {
    const asked = await callHaven('/runs/refund/owner', { request_id: id, session_id: staff.userId });
    const { is_owner: isOwner } = (await asked.json()) as { is_owner?: boolean };
    if (!asked.ok || isOwner !== false) {
      return NextResponse.json({ error: 'You asked for this refund, so another lead must approve it.' }, { status: 403 });
    }
  }

  const body = (await request.json().catch(() => ({}))) as { note?: unknown };
  const note = typeof body.note === 'string' && body.note.trim() ? body.note.trim() : undefined;
  const result = await lumoUserFetch<Record<string, unknown>>(
    staff.token,
    `/jit/${decision}/${encodeURIComponent(id)}`,
    {
      method: 'POST',
      body: JSON.stringify(decision === 'approve' ? { notes: note } : { reason: note }),
    },
  );
  if (!result.ok) {
    return NextResponse.json(
      { error: result.data?.error_description ?? result.data?.error ?? 'LumoAuth refused the decision.' },
      { status: result.status },
    );
  }

  const resumed = await callHaven('/runs/refund/resume', { request_id: id });
  const haven = (await resumed.json()) as { status?: string | null };
  return NextResponse.json({ decision: result.data, refund: resumed.ok ? (haven.status ?? null) : null });
}
