// The routes of the sign-in: /api/auth/login, /api/auth/callback,
// /api/auth/session and /api/auth/logout. The server runs the code exchange
// and keeps the tokens in an encrypted httpOnly cookie.
import { createRouteHandler } from '@lumoauth/nextjs/server';

const handler = createRouteHandler();
type Context = { params: Promise<{ lumoauth: string[] }> };

// Another site must not be able to sign a person out. A GET of logout signs
// out at once only when the browser says that it comes from this app or from
// a typed address. Any other GET of logout gets a page with a button.
export async function GET(request: Request, context: Context) {
  const site = request.headers.get('sec-fetch-site');
  const [action] = (await context.params).lumoauth;
  if (action !== 'logout' || site === 'same-origin' || site === 'none') return handler.GET(request, context);
  return new Response('<p>Do you want to sign out?</p><form method="post"><button>Sign out</button></form>', {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'same-origin',
      // No form-action: Chromium applies it to the redirect to LumoAuth too.
      'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
    },
  });
}

// The origin of the app as the browser sees it. request.url holds the address
// that Next.js listens on, which can differ, so read the request headers.
function appOrigin(request: Request) {
  const protocol = request.headers.get('x-forwarded-proto') ?? new URL(request.url).protocol.slice(0, -1);
  return `${protocol}://${request.headers.get('x-forwarded-host') ?? request.headers.get('host')}`;
}

// Only logout takes a POST, and it must come from a page of this app.
export async function POST(request: Request, context: Context) {
  const origin = request.headers.get('origin');
  const site = request.headers.get('sec-fetch-site');
  if (origin && origin !== 'null' ? origin === appOrigin(request) : site === 'same-origin') {
    return handler.POST(request, context);
  }
  return new Response('Sign-out refused: the request did not come from this app.', { status: 403 });
}
