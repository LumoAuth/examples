import 'server-only';
import { cookies } from 'next/headers';
import { SESSION_COOKIE, standIn, userOfSession, userTokenFor } from './stand-in';

// THE ONLY FILE THAT YOU CHANGE FOR YOUR IDENTITY PROVIDER.
//
// The rest of the application calls `currentUser()` and `userToken()`. Here
// they ask the local stand-in. To use Clerk, Auth0, Supabase, Firebase or
// another provider, replace the bodies of these two functions with the calls
// of its library. The README has the lines for each provider.

/** The user who is signed in to this application with your identity provider. */
export interface User {
  /** The ID of the user at your identity provider: the `sub` of its tokens. */
  id: string;
  name: string;
}

/** The signed-in user of this request, or null. */
export async function currentUser(): Promise<User | null> {
  const idp = standIn();
  if (!idp) return null;
  return userOfSession(idp, (await cookies()).get(SESSION_COOKIE)?.value);
}

/**
 * A JWT of your identity provider for the signed-in user, or null when nobody
 * is signed in. LumoAuth checks its signature, `iss`, `aud`, `exp` and `iat`
 * against the registration of your identity provider, and reads `sub`.
 */
export async function userToken(): Promise<string | null> {
  const idp = standIn();
  if (!idp) return null;
  const user = userOfSession(idp, (await cookies()).get(SESSION_COOKIE)?.value);
  return user ? userTokenFor(idp, user) : null;
}

/** The address of this application. A request from a page of another origin is refused. */
export function appOrigin(): string {
  return new URL(process.env.APP_URL || 'http://localhost:3000').origin;
}

const refuse = (status: number, error: string) => Response.json({ error }, { status });

/**
 * Call this first in every route that does something for a user. It returns
 * the signed-in user, or the answer to send when the request is refused:
 *
 * - 403 `forbidden_origin` when the request does not come from a page of this
 *   application. The browser adds the session cookie by itself, so the cookie
 *   alone does not prove that the user wanted the request (CSRF).
 * - 401 `sign_in_required` without a session.
 */
export async function requireUser(request: Request): Promise<User | Response> {
  // The address of this application comes from the settings, not from the
  // request: a client can send any Host or X-Forwarded-Host header.
  if (request.headers.get('origin') !== appOrigin()) return refuse(403, 'forbidden_origin');
  const user = await currentUser();
  return user ?? refuse(401, 'sign_in_required');
}
