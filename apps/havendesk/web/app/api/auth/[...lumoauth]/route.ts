// Server-side OAuth BFF routes: /api/auth/login, /api/auth/callback,
// /api/auth/session, and /api/auth/logout. Keeps tokens in an encrypted
// httpOnly cookie so server routes can delegate on behalf of the rep.
import { createRouteHandler } from '@lumoauth/nextjs/server';
import { HAVENDESK_SCOPES } from '@/lib/lumo';

const handler = createRouteHandler({
  scope: HAVENDESK_SCOPES,
});

type Context = { params: Promise<{ lumoauth: string[] }> };

function appOrigin(request: Request): string {
  const protocol =
    request.headers.get('x-forwarded-proto') ?? new URL(request.url).protocol.slice(0, -1);
  return `${protocol}://${request.headers.get('x-forwarded-host') ?? request.headers.get('host')}`;
}

export async function GET(request: Request, context: Context) {
  const site = request.headers.get('sec-fetch-site');
  const [action] = (await context.params).lumoauth ?? [];
  if (action !== 'logout' || site === 'same-origin' || site === 'none') {
    return handler.GET(request, context);
  }
  return new Response(
    '<p>Sign out of Havendesk?</p><form method="post"><button>Sign out</button></form>',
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

export async function POST(request: Request, context: Context) {
  const origin = request.headers.get('origin');
  const site = request.headers.get('sec-fetch-site');
  if (origin && origin !== 'null' ? origin === appOrigin(request) : site === 'same-origin') {
    return handler.POST(request, context);
  }
  return new Response('Sign-out refused: the request did not come from Havendesk.', {
    status: 403,
  });
}
