// Server-side OAuth BFF routes: /api/auth/login, /api/auth/callback,
// /api/auth/session, and /api/auth/logout. Keeps tokens in an encrypted
// httpOnly cookie so server routes forward Bearer tokens cleanly to FastAPI.
import { createRouteHandler } from '@lumoauth/nextjs/server';
import { CAREPOINT_SCOPES } from '@/lib/config';
import { STEP_UP_SESSION_COOKIE } from '@/lib/server-session';

const handler = createRouteHandler({
  scope: CAREPOINT_SCOPES,
});

type Context = { params: Promise<{ lumoauth: string[] }> };

function withClearedStepUp(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.append(
    'Set-Cookie',
    `${STEP_UP_SESSION_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax; HttpOnly`,
  );
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export async function GET(request: Request, context: Context) {
  const [action] = (await context.params).lumoauth ?? [];
  const res = await handler.GET(request, context);
  return action === 'logout' ? withClearedStepUp(res) : res;
}

export async function POST(request: Request, context: Context) {
  const [action] = (await context.params).lumoauth ?? [];
  const res = await handler.POST(request, context);
  return action === 'logout' ? withClearedStepUp(res) : res;
}
