// Lists the requests that the signed-in person may decide. LumoAuth accepts only a
// person's access token here: an API key or an agent cannot hold jit:approve.
import { NextResponse } from 'next/server';
import { lumoUserFetch } from '@/lib/lumo';
import { requireStaff } from '@/lib/staff';

export async function GET(request: Request) {
  const staff = await requireStaff(request, 'jit.approve', 'Only a support lead can decide refund requests.');
  if (staff instanceof NextResponse) return staff;

  const result = await lumoUserFetch<Record<string, unknown>>(staff.token, '/jit/pending');
  return NextResponse.json(result.data, { status: result.status });
}
