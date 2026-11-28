// The routes of the sign-in: /api/auth/login, /api/auth/callback,
// /api/auth/session and /api/auth/logout. The server runs the code exchange
// and keeps the tokens in an encrypted httpOnly cookie.
import { createRouteHandler } from '@lumoauth/nextjs/server';

export const { GET, POST } = createRouteHandler();
