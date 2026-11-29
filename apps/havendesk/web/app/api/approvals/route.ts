// Lists pending JIT approval requests for the signed-in representative.
// Always uses the representative's bearer token (an API key cannot hold jit:approve).
import { NextResponse } from 'next/server';
import { auth } from '@lumoauth/nextjs/server';
import { lumoUserFetch } from '@/lib/lumo';

export async function GET() {
  const session = await auth();
  const token = session.getToken();
  if (!session.isSignedIn || !token) {
    return NextResponse.json({ error: 'Sign in first to view approvals.' }, { status: 401 });
  }

  const result = await lumoUserFetch<Record<string, unknown>>(token, '/jit/pending');
  return NextResponse.json(result.data, { status: result.status });
}
