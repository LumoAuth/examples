// Server-side OAuth BFF routes: /api/auth/login, /api/auth/callback,
// /api/auth/session, and /api/auth/logout. Keeps refresh and ID tokens in an
// encrypted httpOnly cookie while letting client hooks read session state.

import { createRouteHandler } from '@lumoauth/nextjs/server';
import { SUNDRY_SCOPES } from '@/lib/lumo';

const handler = createRouteHandler({
  scope: SUNDRY_SCOPES,
  afterSignInUrl: '/checkout',
  afterSignOutUrl: '/',
});

type Context = { params: Promise<{ lumoauth: string[] }> };

function appOrigin(request: Request): string {
  const protocol =
    request.headers.get('x-forwarded-proto') ?? new URL(request.url).protocol.slice(0, -1);
  return `${protocol}://${request.headers.get('x-forwarded-host') ?? request.headers.get('host')}`;
}

export async function GET(request: Request, context: Context) {
  const [action] = (await context.params).lumoauth ?? [];

  if (action === 'logout') {
    const site = request.headers.get('sec-fetch-site');
    if (site !== 'same-origin' && site !== 'none') {
      return new Response(
        '<p>Sign out of Sundry?</p><form method="post"><button>Sign out</button></form>',
        {
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
            'X-Frame-Options': 'DENY',
            'Referrer-Policy': 'same-origin',
            'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
          },
        },
      );
    }
  }

  const response = await handler.GET(request, context);

  // Forward optional `?provider=google` or `?login_hint=...` onto LumoAuth's
  // /oauth/authorize redirect while keeping the sealed PKCE cookie intact.
  if (action === 'login' && response.status >= 300 && response.status < 400) {
    const reqUrl = new URL(request.url);
    const provider = reqUrl.searchParams.get('provider')?.trim().toLowerCase();
    const loginHint = reqUrl.searchParams.get('login_hint')?.trim();
    const location = response.headers.get('location');

    if (location && ((provider && /^[a-z0-9_-]{1,32}$/.test(provider)) || loginHint)) {
      const target = new URL(location);
      if (provider && /^[a-z0-9_-]{1,32}$/.test(provider)) {
        target.searchParams.set('provider', provider);
      }
      if (loginHint && loginHint.length <= 254) {
        target.searchParams.set('login_hint', loginHint);
      }
      const headers = new Headers(response.headers);
      headers.set('location', target.toString());
      return new Response(response.body, { status: response.status, headers });
    }
  }

  return response;
}

export async function POST(request: Request, context: Context) {
  const origin = request.headers.get('origin');
  const site = request.headers.get('sec-fetch-site');
  if (origin && origin !== 'null' ? origin === appOrigin(request) : site === 'same-origin') {
    return handler.POST(request, context);
  }
  return new Response('Sign-out refused: the request did not come from Sundry.', {
    status: 403,
  });
}
