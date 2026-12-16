// /api/auth/login, /api/auth/callback and /api/auth/logout. The tokens stay in
// an encrypted httpOnly cookie, and no route hands them to the browser.
import { createRouteHandler } from '@lumoauth/nextjs/server';
import { getConfigStatus, getLumoConfig } from '@/lib/config';
import { ELEVATIONS, cookie } from '@/lib/server-session';

type Context = { params: Promise<{ lumoauth: string[] }> };

async function handle(method: 'GET' | 'POST', request: Request, context: Context) {
  if (!getConfigStatus().ready) {
    return Response.json({ error: 'carepoint_unconfigured' }, { status: 503 });
  }
  const response = await createRouteHandler(getLumoConfig())[method](request, context);
  const [action] = (await context.params).lumoauth ?? [];
  if (action !== 'logout' && action !== 'callback') return response;

  // A new or ended session never keeps the stronger tokens of the last one.
  const headers = new Headers(response.headers);
  for (const { cookie: name } of Object.values(ELEVATIONS)) {
    headers.append('Set-Cookie', cookie(name, '', 0));
  }
  return new Response(response.body, { status: response.status, headers });
}

export const GET = (request: Request, context: Context) => handle('GET', request, context);
export const POST = (request: Request, context: Context) => handle('POST', request, context);
