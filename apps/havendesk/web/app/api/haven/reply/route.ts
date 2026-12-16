// Posts the reply that the representative reviewed. Haven sends it for that person.
import { NextResponse } from 'next/server';
import { callHaven } from '@/lib/haven';
import { requireStaff } from '@/lib/staff';

export async function POST(request: Request) {
  const staff = await requireStaff(request, 'tickets.reply', 'Only support staff can reply to customers.');
  if (staff instanceof NextResponse) return staff;

  const body = (await request.json().catch(() => ({}))) as { ticketId?: unknown; replyBody?: unknown };
  if (typeof body.ticketId !== 'string' || typeof body.replyBody !== 'string' || !body.replyBody.trim()) {
    return NextResponse.json({ error: 'ticketId and replyBody are required.' }, { status: 400 });
  }
  return callHaven('/runs/reply', {
    ticket_id: body.ticketId,
    body: body.replyBody,
    user_access_token: staff.token,
    session_id: staff.userId,
  });
}
