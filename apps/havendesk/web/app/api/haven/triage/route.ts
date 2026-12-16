// Haven reads one ticket for the signed-in representative and drafts a reply.
// Haven exchanges the person's access token for delegated ones (RFC 8693).
import { NextResponse } from 'next/server';
import { callHaven } from '@/lib/haven';
import { requireStaff } from '@/lib/staff';

export async function POST(request: Request) {
  const staff = await requireStaff(request, 'tickets.read', 'Only support staff can work tickets with Haven.');
  if (staff instanceof NextResponse) return staff;

  const body = (await request.json().catch(() => ({}))) as { ticketId?: unknown };
  if (typeof body.ticketId !== 'string' || !body.ticketId) {
    return NextResponse.json({ error: 'ticketId is required.' }, { status: 400 });
  }
  return callHaven('/runs/triage', {
    ticket_id: body.ticketId,
    user_access_token: staff.token,
    session_id: staff.userId,
  });
}
