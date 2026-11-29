import { NextResponse } from 'next/server';
import { auth } from '@lumoauth/nextjs/server';
import { accountUrls, conciergeAgentUrl } from '@/lib/lumo';

export async function GET() {
  const session = await auth();
  if (!session.isSignedIn) {
    return NextResponse.json({ ok: false, error: 'Sign in first.' }, { status: 401 });
  }

  try {
    const response = await fetch(`${conciergeAgentUrl()}/state`, {
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    });
    const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    return NextResponse.json(
      {
        ...data,
        urls: accountUrls(),
        vaultEnvConfigured: {
          calendar: Boolean(process.env.CALENDAR_CONNECTION_ID),
          travel: Boolean(process.env.TRAVEL_CONNECTION_ID),
        },
      },
      { status: response.status },
    );
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error:
          error instanceof Error
            ? `Cannot reach Concierge agent at ${conciergeAgentUrl()}: ${error.message}`
            : 'Cannot reach Concierge agent.',
        urls: accountUrls(),
      },
      { status: 502 },
    );
  }
}
