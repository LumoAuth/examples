// Runs before each page. It sends a signed-out visitor of /dashboard to
// sign-in, and it replaces an access token that is about to expire.
// Next.js 16 names this file proxy.ts. Next.js 14 and 15 name it middleware.ts.
import { lumoAuthMiddleware } from '@lumoauth/nextjs/server';

export default lumoAuthMiddleware({ protect: ['/dashboard/:path*'] });

export const config = { matcher: ['/((?!_next/static|_next/image).*)'] };
