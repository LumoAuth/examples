// Starts an RFC 9470 step-up authentication flow by redirecting the clinician
// back to LumoAuth with `acr_values` and `max_age` from the Records API's
// 401 `WWW-Authenticate` challenge.
import { AuthModule } from '@lumoauth/client';
import { CAREPOINT_SCOPES, getCarepointConfig } from '@/lib/config';
import {
  STEP_UP_PKCE_COOKIE,
  resolveRequestOrigin,
  sealPayload,
  type StepUpPkceState,
} from '@/lib/server-session';

function safeReturnTo(raw: string | null): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//')) return '/';
  return raw;
}

export async function GET(request: Request): Promise<Response> {
  const cfg = getCarepointConfig();
  if (!cfg.orgId || !cfg.clientId || !cfg.sessionSecret) {
    return Response.json({ error: 'carepoint_unconfigured' }, { status: 503 });
  }

  const reqUrl = new URL(request.url);
  const acrValues = reqUrl.searchParams.get('acr_values') || 'urn:lumoauth:acr:mfa';
  const maxAge = reqUrl.searchParams.get('max_age') || '300';
  const returnTo = safeReturnTo(reqUrl.searchParams.get('return_to'));

  const origin = resolveRequestOrigin(request);
  const redirectUri = `${origin}/api/auth/step-up/callback`;

  const authModule = new AuthModule({
    baseUrl: cfg.baseUrl,
    orgId: cfg.orgId,
    clientId: cfg.clientId,
  });

  const extraParams: Record<string, string> = {
    acr_values: acrValues,
    max_age: maxAge,
  };
  if (cfg.recordsApiResource) {
    extraParams.resource = cfg.recordsApiResource;
  }

  const { url, codeVerifier, state } = await authModule.buildAuthorizationUrl({
    redirectUri,
    scope: CAREPOINT_SCOPES,
    extraParams,
  });

  const pkceState: StepUpPkceState = {
    codeVerifier,
    state,
    returnTo,
    redirectUri,
  };

  const secure = origin.startsWith('https:') ? '; Secure' : '';
  const headers = new Headers({ Location: url });
  headers.append(
    'Set-Cookie',
    `${STEP_UP_PKCE_COOKIE}=${sealPayload(pkceState, cfg.sessionSecret)}; Path=/; Max-Age=600; SameSite=Lax; HttpOnly${secure}`,
  );
  return new Response(null, { status: 302, headers });
}
