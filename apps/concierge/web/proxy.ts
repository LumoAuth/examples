// Keeps the encrypted httpOnly session cookie fresh once Concierge is configured,
// while letting first-run visitors reach the ConfigGuard screen without throwing.
import { NextResponse, type NextRequest } from 'next/server';
import { lumoAuthMiddleware } from '@lumoauth/nextjs/server';

const authProxy = lumoAuthMiddleware({
  protect: [],
});

export default function proxy(req: NextRequest) {
  const configured =
    Boolean(process.env.NEXT_PUBLIC_LUMOAUTH_ORG_ID) &&
    Boolean(process.env.NEXT_PUBLIC_LUMOAUTH_CLIENT_ID) &&
    Boolean(process.env.LUMOAUTH_SECRET);

  if (!configured) {
    return NextResponse.next();
  }
  return authProxy(req);
}

export const config = {
  matcher: ['/((?!_next/static|_next/image).*)'],
};
