// OIDC Back-Channel Logout 1.0 receiver.
// LumoAuth posts `logout_token=<JWT>` here when the employee signs out from
// the ERP (SAML SLO), signs out in the Portal, or is blocked as a leaver.
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { getConfigStatus } from '@/lib/config';
import { recordBackchannelLogout } from '@/lib/revoked-sessions';

const LOGOUT_EVENT = 'http://schemas.openid.net/event/backchannel-logout';

export async function POST(request: Request): Promise<Response> {
  const cfg = getConfigStatus();
  const clientId = (process.env.NEXT_PUBLIC_LUMOAUTH_CLIENT_ID || '').trim();
  if (!cfg.orgId || !clientId) {
    return Response.json({ error: 'server_not_configured' }, { status: 503 });
  }

  let logoutToken = '';
  const contentType = request.headers.get('content-type') || '';
  if (contentType.includes('application/x-www-form-urlencoded')) {
    const body = await request.text();
    logoutToken = new URLSearchParams(body).get('logout_token') || '';
  } else {
    try {
      const form = await request.formData();
      logoutToken = String(form.get('logout_token') || '');
    } catch {
      return Response.json({ error: 'invalid_request' }, { status: 400 });
    }
  }

  if (!logoutToken) {
    return Response.json({ error: 'invalid_request', error_description: 'Missing logout_token.' }, { status: 400 });
  }

  const issuer = `${cfg.domain}/orgs/${encodeURIComponent(cfg.orgId)}/api/v1`;
  const jwks = createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`));

  try {
    const { payload } = await jwtVerify(logoutToken, jwks, {
      issuer,
      audience: clientId,
      typ: 'logout+jwt',
    });

    const events = payload.events as Record<string, unknown> | undefined;
    const hasLogoutEvent = Boolean(events && typeof events === 'object' && LOGOUT_EVENT in events);
    const hasIdentity = typeof payload.sid === 'string' || typeof payload.sub === 'string';
    if (!hasLogoutEvent || payload.nonce !== undefined || !hasIdentity) {
      throw new Error('Logout token failed OIDC Back-Channel Logout claim checks.');
    }

    recordBackchannelLogout({
      sid: typeof payload.sid === 'string' ? payload.sid : null,
      sub: typeof payload.sub === 'string' ? payload.sub : null,
      jti: typeof payload.jti === 'string' ? payload.jti : null,
      iatSeconds: typeof payload.iat === 'number' ? payload.iat : undefined,
    });

    return new Response(null, {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch {
    return Response.json(
      { error: 'invalid_request', error_description: 'Logout token signature or claims rejected.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
