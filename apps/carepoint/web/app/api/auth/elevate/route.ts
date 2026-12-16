// Starts a second sign-in for one purpose:
//   break_glass  a recent second factor, as the 401 of the Records API asks (RFC 9470)
//   roster       the scope `abac:write`, for an administrator
import { AuthModule } from '@lumoauth/client';
import { auth } from '@lumoauth/nextjs/server';
import { getCarepointConfig, getConfigStatus, getLumoConfig } from '@/lib/config';
import {
  ELEVATIONS,
  PENDING_COOKIE,
  cookie,
  seal,
  type Elevation,
  type PendingElevation,
} from '@/lib/server-session';

/** Keeps only a path of this application. */
function safeReturnTo(raw: string | null, appUrl: string): string {
  try {
    const target = new URL(raw ?? '/', appUrl);
    return target.origin === new URL(appUrl).origin ? `${target.pathname}${target.search}` : '/';
  } catch {
    return '/';
  }
}

export async function GET(request: Request): Promise<Response> {
  if (!getConfigStatus().ready) {
    return Response.json({ error: 'carepoint_unconfigured' }, { status: 503 });
  }
  const cfg = getCarepointConfig();
  const query = new URL(request.url).searchParams;
  const purpose: Elevation = query.get('purpose') === 'roster' ? 'roster' : 'break_glass';
  const returnTo = safeReturnTo(query.get('return_to'), cfg.appUrl);

  const session = await auth(getLumoConfig());
  if (!session.isSignedIn || !session.userId) {
    const login = `/api/auth/login?return_to=${encodeURIComponent(returnTo)}`;
    return Response.redirect(new URL(login, cfg.appUrl), 302);
  }

  // The Records API checks the result again, so these values only tell
  // LumoAuth what to ask the person for.
  const acr = query.get('acr_values') ?? '';
  const maxAge = query.get('max_age') ?? '';
  const extraParams: Record<string, string> =
    purpose === 'break_glass'
      ? {
          acr_values: /^urn:lumoauth:acr:[a-z:]+$/.test(acr) ? acr : 'urn:lumoauth:acr:mfa',
          max_age: /^\d{1,4}$/.test(maxAge) ? maxAge : '300',
        }
      : {};

  const { url, codeVerifier, state } = await new AuthModule({
    baseUrl: cfg.baseUrl,
    orgId: cfg.orgId,
    clientId: cfg.clientId,
  }).buildAuthorizationUrl({
    redirectUri: `${cfg.appUrl}/api/auth/elevate/callback`,
    scope: ELEVATIONS[purpose].scope,
    extraParams,
  });

  const pending: PendingElevation = {
    purpose,
    codeVerifier,
    state,
    returnTo,
    userId: session.userId,
  };
  const headers = new Headers({ Location: url, 'Cache-Control': 'no-store' });
  headers.append(
    'Set-Cookie',
    cookie(PENDING_COOKIE, seal(pending, cfg.sessionSecret, PENDING_COOKIE), 600),
  );
  return new Response(null, { status: 302, headers });
}
