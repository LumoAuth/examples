// Mounts `@lumoauth/nextjs/server` sign-in, callback, session, and CSRF-guarded
// sign-out routes at `/api/auth/[...lumoauth]`.
//
// Extends `/api/auth/login` to forward two LumoAuth B2B query parameters onto
// the `/oauth/authorize` redirect while keeping PKCE and cookie sealing inside
// `@lumoauth/nextjs/server`:
//   - `organization=<slug>`: switches directly into a customer organization
//   - `login_hint=<email>`: pre-fills the email for domain-routed SAML/OIDC SSO

import { createRouteHandler } from '@lumoauth/nextjs/server';

const baseHandlers = createRouteHandler({
  afterSignInUrl: '/',
  afterSignOutUrl: '/',
});

type RouteContext = { params: Promise<{ lumoauth?: string[] }> };

const VALID_ORG_SLUG = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;

export async function GET(request: Request, context: RouteContext): Promise<Response> {
  const response = await baseHandlers.GET(request, context);
  const { lumoauth } = await context.params;
  const action = lumoauth?.[0];

  if (action !== 'login' || response.status !== 302) {
    return response;
  }

  const reqUrl = new URL(request.url);
  const organization = reqUrl.searchParams.get('organization')?.trim() || '';
  const loginHint = reqUrl.searchParams.get('login_hint')?.trim() || '';

  if (!organization && !loginHint) {
    return response;
  }

  const location = response.headers.get('location');
  if (!location) {
    return response;
  }

  const authorizeUrl = new URL(location);
  if (organization && VALID_ORG_SLUG.test(organization)) {
    authorizeUrl.searchParams.set('organization', organization);
  }
  if (loginHint && loginHint.length <= 254) {
    authorizeUrl.searchParams.set('login_hint', loginHint);
  }

  const headers = new Headers(response.headers);
  headers.set('location', authorizeUrl.toString());
  return new Response(null, { status: 302, headers });
}

export async function POST(request: Request, context: RouteContext): Promise<Response> {
  return baseHandlers.POST(request, context);
}
