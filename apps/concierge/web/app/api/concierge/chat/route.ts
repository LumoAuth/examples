import { NextResponse } from 'next/server';
import { auth, currentUser } from '@lumoauth/nextjs/server';
import { conciergeAgentUrl } from '@/lib/lumo';

export async function POST(request: Request) {
  const session = await auth();
  if (!session.isSignedIn) {
    return NextResponse.json({ ok: false, error: 'Sign in with a passkey or magic link first.' }, { status: 401 });
  }

  const userAccessToken = session.getToken();
  if (!userAccessToken) {
    return NextResponse.json(
      { ok: false, error: 'Session access token is stale. Reload the page to refresh.' },
      { status: 401 },
    );
  }

  const body = (await request.json().catch(() => ({}))) as { message?: string };
  const user = await currentUser();
  const userEmail = (typeof user?.email === 'string' && user.email) || process.env.APPROVER_EMAIL || '';

  try {
    const response = await fetch(`${conciergeAgentUrl()}/chat`, {
      method: 'POST',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        message: body.message ?? '',
        userAccessToken,
        userEmail,
        sessionId: session.userId ?? userEmail ?? 'concierge-user',
      }),
    });
    const data = await response.json().catch(() => ({ ok: false, error: 'Invalid agent response.' }));
    return NextResponse.json(data, { status: response.status });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error:
          error instanceof Error
            ? `Cannot reach Concierge agent at ${conciergeAgentUrl()}: ${error.message}`
            : 'Cannot reach Concierge agent.',
      },
      { status: 502 },
    );
  }
}
