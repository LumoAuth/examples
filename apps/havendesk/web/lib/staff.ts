/**
 * Checks that every API route of the dashboard runs before it does anything:
 * a signed-in person, a request from a page of this application, and the
 * LumoAuth permission that the action needs.
 */
import 'server-only';

import { NextResponse } from 'next/server';
import { auth } from '@lumoauth/nextjs/server';
import { lumoBaseUrl } from './lumo';

export interface Staff {
  userId: string;
  token: string;
}

/** Asks LumoAuth whether the signed-in person holds a permission. */
export async function hasPermission(token: string, permission: string): Promise<boolean> {
  const response = await fetch(`${lumoBaseUrl()}/api/v1/authz/check`, {
    method: 'POST',
    cache: 'no-store',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ permission }),
  });
  if (!response.ok) return false;
  const body = (await response.json().catch(() => ({}))) as { allowed?: boolean };
  return body.allowed === true;
}

/** True when the browser says that a page of this application sent the request. */
function isSameOrigin(request: Request): boolean {
  const site = request.headers.get('sec-fetch-site');
  if (site) return site === 'same-origin';
  const origin = request.headers.get('origin');
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host');
  return origin !== null && URL.canParse(origin) && new URL(origin).host === host;
}

/**
 * Returns the person, or the response that refuses the request.
 * `refusal` is the text that the person reads without the permission.
 */
export async function requireStaff(
  request: Request,
  permission: string,
  refusal: string,
): Promise<Staff | NextResponse> {
  if (request.method !== 'GET' && !isSameOrigin(request)) {
    return NextResponse.json({ error: 'The request did not come from Havendesk.' }, { status: 403 });
  }
  const session = await auth();
  const token = session.getToken();
  if (!session.isSignedIn || !session.userId || !token) {
    return NextResponse.json({ error: 'Sign in first.' }, { status: 401 });
  }
  if (!(await hasPermission(token, permission))) {
    return NextResponse.json({ error: refusal }, { status: 403 });
  }
  return { userId: session.userId, token };
}
