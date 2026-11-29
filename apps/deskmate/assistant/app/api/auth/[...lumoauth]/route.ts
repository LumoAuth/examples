// Mounts /api/auth/login, /api/auth/callback, and /api/auth/logout for
// Organization A (the identity provider). The server runs the PKCE code
// exchange and seals the tokens—including the employee's ID token—into an
// encrypted httpOnly cookie.
import { createRouteHandler } from '@lumoauth/nextjs/server';
import { getServerConfig, nextAuthOverrides } from '@/lib/config';

type Context = { params: Promise<{ lumoauth: string[] }> };

function appOrigin(request: Request): string {
  const protocol = request.headers.get('x-forwarded-proto') ?? new URL(request.url).protocol.slice(0, -1);
  return `${protocol}://${request.headers.get('x-forwarded-host') ?? request.headers.get('host')}`;
}

function unconfiguredResponse(): Response {
  return Response.json(
    {
      error: 'configuration_incomplete',
      message: 'Deskmate is missing required environment variables. Open / to view the setup checklist.',
    },
    { status: 503 },
  );
}

// Guard GET /api/auth/logout against cross-site logout CSRF: only sign out
// directly when the browser reports same-origin or a typed URL.
export async function GET(request: Request, context: Context) {
  const cfg = getServerConfig();
  if (!cfg) return unconfiguredResponse();

  const handler = createRouteHandler(nextAuthOverrides(cfg));
  const site = request.headers.get('sec-fetch-site');
  const [action] = (await context.params).lumoauth;

  if (action !== 'logout' || site === 'same-origin' || site === 'none') {
    return handler.GET(request, context);
  }

  return new Response(
    '<!doctype html><html lang="en"><body><p>Do you want to sign out of Deskmate?</p><form method="post"><button type="submit">Sign out</button></form></body></html>',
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

// Only logout accepts POST, and only when the request comes from this app.
export async function POST(request: Request, context: Context) {
  const cfg = getServerConfig();
  if (!cfg) return unconfiguredResponse();

  const origin = request.headers.get('origin');
  const site = request.headers.get('sec-fetch-site');
  if (origin && origin !== 'null' ? origin === appOrigin(request) : site === 'same-origin') {
    const handler = createRouteHandler(nextAuthOverrides(cfg));
    return handler.POST(request, context);
  }

  return new Response('Sign-out refused: the request did not come from this app.', { status: 403 });
}
