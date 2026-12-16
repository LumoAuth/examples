// The dashboard asks this route every few seconds while a refund waits. Haven looks
// at LumoAuth's decisions, finishes or stops the refunds, and reports the changes.
import { NextResponse } from 'next/server';
import { callHaven } from '@/lib/haven';
import { requireStaff } from '@/lib/staff';

export async function POST(request: Request) {
  const staff = await requireStaff(request, 'tickets.refund', 'Only support staff can ask for a refund.');
  if (staff instanceof NextResponse) return staff;
  return callHaven('/runs/refunds/sync', { session_id: staff.userId });
}
