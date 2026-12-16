// Exchanges the code of the second sign-in and keeps the new token in its own
// httpOnly cookie. The person must be the one who has the session.
import { AuthModule } from '@lumoauth/client';
import { cookies } from 'next/headers';
import { getCarepointConfig } from '@/lib/config';
import {
  ELEVATED_MAX_AGE,
  ELEVATIONS,
  PENDING_COOKIE,
  cookie,
  decodeJwt,
  seal,
  unseal,
  type PendingElevation,
} from '@/lib/server-session';

export async function GET(request: Request): Promise<Response> {
  const cfg = getCarepointConfig();
  const query = new URL(request.url).searchParams;
  const pending = unseal<PendingElevation>(
    (await cookies()).get(PENDING_COOKIE)?.value,
    cfg.sessionSecret,
    PENDING_COOKIE,
  );

  const finish = (returnTo: string, result: string, extraCookie?: string) => {
    const target = new URL(returnTo, cfg.appUrl);
    target.searchParams.set('elevated', result);
    const headers = new Headers({ Location: target.toString(), 'Cache-Control': 'no-store' });
    headers.append('Set-Cookie', cookie(PENDING_COOKIE, '', 0));
    if (extraCookie) headers.append('Set-Cookie', extraCookie);
    return new Response(null, { status: 302, headers });
  };

  const code = query.get('code');
  if (!pending || query.get('state') !== pending.state) return finish('/', 'invalid_state');
  if (!code) return finish(pending.returnTo, 'cancelled');

  try {
    const tokens = await new AuthModule({
      baseUrl: cfg.baseUrl,
      orgId: cfg.orgId,
      clientId: cfg.clientId,
    }).exchangeCodeForTokens({
      code,
      codeVerifier: pending.codeVerifier,
      redirectUri: `${cfg.appUrl}/api/auth/elevate/callback`,
      clientSecret: cfg.clientSecret,
    });
    if (decodeJwt(tokens.access_token)?.payload.sub !== pending.userId) {
      return finish(pending.returnTo, 'different_person');
    }
    const { cookie: name } = ELEVATIONS[pending.purpose];
    const lifetime = Math.min(tokens.expires_in || ELEVATED_MAX_AGE, ELEVATED_MAX_AGE);
    const sealed = seal(
      { accessToken: tokens.access_token, expiresAt: Date.now() + lifetime * 1000 },
      cfg.sessionSecret,
      name,
    );
    return finish(pending.returnTo, pending.purpose, cookie(name, sealed, lifetime));
  } catch {
    return finish(pending.returnTo, 'exchange_failed');
  }
}
