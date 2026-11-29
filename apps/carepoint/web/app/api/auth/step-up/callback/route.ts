// Completes the RFC 9470 step-up code exchange and seals the stepped-up
// access token (carrying fresh `acr`, `amr`, and `auth_time`) in an httpOnly cookie.
import { AuthModule } from '@lumoauth/client';
import { getCarepointConfig } from '@/lib/config';
import {
  STEP_UP_PKCE_COOKIE,
  STEP_UP_SESSION_COOKIE,
  decodeJwtPayload,
  resolveRequestOrigin,
  sealPayload,
  unsealPayload,
  type StepUpPkceState,
  type StepUpTokenRecord,
} from '@/lib/server-session';

function readCookie(request: Request, name: string): string | undefined {
  const header = request.headers.get('cookie');
  if (!header) return undefined;
  const hit = header.split('; ').find((part) => part.startsWith(`${name}=`));
  return hit?.slice(name.length + 1);
}

export async function GET(request: Request): Promise<Response> {
  const cfg = getCarepointConfig();
  const origin = resolveRequestOrigin(request);
  const secure = origin.startsWith('https:') ? '; Secure' : '';
  const clearPkce = `${STEP_UP_PKCE_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax; HttpOnly${secure}`;

  const reqUrl = new URL(request.url);
  const code = reqUrl.searchParams.get('code');
  const state = reqUrl.searchParams.get('state');
  const pkce = unsealPayload<StepUpPkceState>(
    readCookie(request, STEP_UP_PKCE_COOKIE),
    cfg.sessionSecret,
  );

  if (!code || !state || !pkce || pkce.state !== state) {
    const headers = new Headers({ Location: `${origin}/?step_up_error=invalid_state` });
    headers.append('Set-Cookie', clearPkce);
    return new Response(null, { status: 302, headers });
  }

  try {
    const authModule = new AuthModule({
      baseUrl: cfg.baseUrl,
      orgId: cfg.orgId,
      clientId: cfg.clientId,
    });
    const tokens = await authModule.exchangeCodeForTokens({
      code,
      codeVerifier: pkce.codeVerifier,
      redirectUri: pkce.redirectUri,
      clientSecret: cfg.clientSecret || undefined,
    });

    const claims = decodeJwtPayload(tokens.access_token);
    const record: StepUpTokenRecord = {
      accessToken: tokens.access_token,
      expiresAt: Date.now() + (tokens.expires_in || 3600) * 1000,
      authTime: typeof claims?.auth_time === 'number' ? claims.auth_time : null,
      acr: typeof claims?.acr === 'string' ? claims.acr : null,
    };

    const target = new URL(pkce.returnTo, origin);
    target.searchParams.set('stepped_up', '1');

    const headers = new Headers({ Location: target.toString() });
    headers.append(
      'Set-Cookie',
      `${STEP_UP_SESSION_COOKIE}=${sealPayload(record, cfg.sessionSecret)}; Path=/; Max-Age=3600; SameSite=Lax; HttpOnly${secure}`,
    );
    headers.append('Set-Cookie', clearPkce);
    return new Response(null, { status: 302, headers });
  } catch {
    const headers = new Headers({
      Location: `${origin}${pkce.returnTo}${pkce.returnTo.includes('?') ? '&' : '?'}step_up_error=exchange_failed`,
    });
    headers.append('Set-Cookie', clearPkce);
    return new Response(null, { status: 302, headers });
  }
}
