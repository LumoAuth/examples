// Sign-in routes: /api/auth/login, /api/auth/callback and /api/auth/logout. The
// tokens stay in an encrypted httpOnly cookie that only the server can read.
import { createRouteHandler } from '@lumoauth/nextjs/server';
import { CONCIERGE_SCOPES } from '@/lib/lumo';

const handler = createRouteHandler({
  scope: CONCIERGE_SCOPES,
  // Page scripts never need the access token, so do not serve it.
  sessionRoute: false,
});

type Context = { params: Promise<{ lumoauth: string[] }> };

export async function GET(request: Request, context: Context) {
  // LumoAuth returns here with `error` when it refuses the sign-in. Show the code.
  const url = new URL(request.url);
  const error = url.searchParams.get('error');
  if (url.pathname.endsWith('/callback') && error) {
    const code = /^[a-z_]{1,40}$/.test(error) ? error : 'unknown';
    return new Response(null, { status: 302, headers: { Location: `/?signin_error=${code}` } });
  }
  return handler.GET(request, context);
}

// The SDK refuses a sign-out that another site sends.
export const POST = handler.POST;
