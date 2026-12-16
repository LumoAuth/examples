/**
 * Calls the Concierge agent. Every API route of the app goes through here, so every one
 * needs a signed-in person, and a change needs a request from a page of this app. The
 * access token of the person goes to the agent and never to the browser.
 */
import 'server-only';

import { NextResponse } from 'next/server';
import { auth, currentUser } from '@lumoauth/nextjs/server';

/** True when the browser says that a page of this app sent the request. */
function isSameOrigin(request: Request): boolean {
  const site = request.headers.get('sec-fetch-site');
  if (site) return site === 'same-origin';
  const origin = request.headers.get('origin');
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host');
  return origin !== null && URL.canParse(origin) && new URL(origin).host === host;
}

export async function callAgent(
  request: Request,
  path: string,
  body: Record<string, unknown> = {},
): Promise<NextResponse> {
  if (request.method !== 'GET' && !isSameOrigin(request)) {
    return NextResponse.json({ error: 'The request did not come from Concierge.' }, { status: 403 });
  }
  const session = await auth();
  const userAccessToken = session.getToken();
  if (!session.isSignedIn || !session.userId || !userAccessToken) {
    return NextResponse.json({ error: 'Sign in first.' }, { status: 401 });
  }
  const user = await currentUser();
  const agentUrl = (process.env.CONCIERGE_AGENT_URL || 'http://localhost:4101').replace(/\/+$/, '');
  try {
    const response = await fetch(`${agentUrl}${path}`, {
      method: request.method,
      cache: 'no-store',
      ...(request.method === 'GET'
        ? {}
        : {
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...body, userId: session.userId, userEmail: user?.email, userAccessToken }),
          }),
    });
    return NextResponse.json(await response.json(), { status: response.status });
  } catch {
    return NextResponse.json(
      { error: 'Concierge does not answer. Check that the agent service runs.' },
      { status: 502 },
    );
  }
}
