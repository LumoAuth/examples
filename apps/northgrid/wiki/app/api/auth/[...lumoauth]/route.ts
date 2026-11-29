// Mounts `@lumoauth/nextjs/server` OIDC routes:
//   - GET  /api/auth/login     (PKCE authorization code start)
//   - GET  /api/auth/callback  (code exchange -> encrypted httpOnly cookie)
//   - GET  /api/auth/session   (session status and token refresh)
//   - GET/POST /api/auth/logout (CSRF-checked token revocation + LumoAuth /oauth/logout SLO)
import { createRouteHandler } from '@lumoauth/nextjs/server';

export const { GET, POST } = createRouteHandler({
  scope: 'openid profile email',
  afterSignInUrl: '/',
  afterSignOutUrl: '/',
});
