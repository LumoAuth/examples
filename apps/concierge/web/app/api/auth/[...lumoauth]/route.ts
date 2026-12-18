// Sign-in routes: /api/auth/login, /api/auth/callback and /api/auth/logout. The
// tokens stay in an encrypted httpOnly cookie that only the server can read.
import { createRouteHandler } from '@lumoauth/nextjs/server';
import { CONCIERGE_SCOPES } from '@/lib/lumo';

// The SDK refuses a sign-out that another site sends.
export const { GET, POST } = createRouteHandler({
  scope: CONCIERGE_SCOPES,
  // Page scripts never need the access token, so do not serve it.
  sessionRoute: false,
  // A refused or failed sign-in ends on the start page with `?sign_in_error=<code>`.
  signInErrorUrl: '/',
});
