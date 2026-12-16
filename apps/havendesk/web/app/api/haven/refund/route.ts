// Asks Haven for a refund. The permission check here decides who may ask: Haven
// refunds under its own name, and the approval request names the person. Under $100 the auto-approve rule lets it through. From
// $100 on Haven pauses until a support lead decides.
import { NextResponse } from 'next/server';
import { currentUser } from '@lumoauth/nextjs/server';
import { callHaven } from '@/lib/haven';
import { requireStaff } from '@/lib/staff';

export async function POST(request: Request) {
  const staff = await requireStaff(request, 'tickets.refund', 'Only support staff can ask for a refund.');
  if (staff instanceof NextResponse) return staff;

  const body = (await request.json().catch(() => ({}))) as {
    ticketId?: unknown;
    invoiceId?: unknown;
    amountUsd?: unknown;
  };
  const amount = body.amountUsd;
  if (
    typeof body.ticketId !== 'string' ||
    typeof body.invoiceId !== 'string' ||
    typeof amount !== 'number' ||
    !(amount > 0)
  ) {
    return NextResponse.json(
      { error: 'ticketId, invoiceId and a positive amountUsd are required.' },
      { status: 400 },
    );
  }
  const user = await currentUser();
  return callHaven('/runs/refund', {
    ticket_id: body.ticketId,
    invoice_id: body.invoiceId,
    amount_usd: amount,
    reason: 'The customer asked for it',
    requested_by: String(user?.email ?? staff.userId),
    session_id: staff.userId,
  });
}
