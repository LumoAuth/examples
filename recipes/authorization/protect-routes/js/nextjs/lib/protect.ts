// An API in Next.js with three routes: one for everybody, one for a valid
// access token, and one that needs the permission documents.edit. The two
// wrappers in this file ask LumoAuth about the bearer token of the request
// before the handler runs.
//
//   cd authorization/protect-routes/js/nextjs && npm install && npm run dev
//
// The client comes from @lumoauth/client: the root of @lumoauth/nextjs is
// for client components, and a route handler runs on the server.
import { LumoAuth, LumoAuthApiError } from '@lumoauth/client';

type Caller = { lumo: LumoAuth; sub: string };
type Handler<C> = (request: Request, context: C & Caller) => Response | Promise<Response>;

const unauthorized = () =>
  Response.json({ error: 'invalid_token' }, { status: 401, headers: { 'WWW-Authenticate': 'Bearer' } });

// LumoAuth answers 401 for a token that it does not accept.
const refused = (error: unknown) => error instanceof LumoAuthApiError && error.statusCode === 401;

// 401 without a token that LumoAuth accepts. Otherwise the handler gets the
// subject of the token, and a client that calls LumoAuth with that token.
export function withToken<C>(handler: Handler<C>) {
  return async (request: Request, context: C) => {
    const token = /^Bearer (\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
    if (!token) return unauthorized();
    const lumo = new LumoAuth({
      baseUrl: process.env.LUMOAUTH_URL ?? 'https://app.lumoauth.dev',
      orgId: process.env.LUMOAUTH_ORG_ID,
      token,
    });
    let sub: string;
    try {
      ({ sub } = await lumo.auth.getUserInfo(token));
    } catch (error) {
      if (refused(error)) return unauthorized();
      throw error;
    }
    return handler(request, { ...context, lumo, sub });
  };
}

// 403 when the caller does not hold the permission. LumoAuth checks it with
// the token of the caller.
export function withPermission<C>(slug: string, handler: Handler<C>) {
  return withToken<C>(async (request, context) => {
    let allowed: boolean;
    try {
      allowed = await context.lumo.permissions.check(slug);
    } catch (error) {
      if (refused(error)) return unauthorized();
      throw error;
    }
    if (!allowed) return Response.json({ error: 'forbidden', permission: slug }, { status: 403 });
    return handler(request, context);
  });
}
