import { NextResponse } from 'next/server';
import { auth } from '@lumoauth/nextjs/server';
import { conciergeAgentUrl } from '@/lib/lumo';

type Context = { params: Promise<{ token: string }> };

export async function GET(_request: Request, context: Context) {
  const session = await auth();
  if (!session.isSignedIn) {
    return NextResponse.json({ ok: false, error: 'Sign in first.' }, { status: 401 });
  }

  const { token } = await context.params;
  try {
    const response = await fetch(
      `${conciergeAgentUrl()}/approvals/${encodeURIComponent(token)}/status`,
      { cache: 'no-store', headers: { Accept: 'application/json' } },
    );
    const data = await response.json().catch(() => ({ ok: false, error: 'Invalid approval status response.' }));
    return NextResponse.json(data, { status: response.status });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : 'Approval status request failed.' },
      { status: 502 },
    );
  }
}
