// Next.js 16 proxy: refreshes the httpOnly LumoAuth session cookie before each
// request once configured, and lets unconfigured first-run requests reach the
// ConfigCheck screen without throwing.
import { NextResponse, type NextRequest } from 'next/server';
import { lumoAuthMiddleware } from '@lumoauth/nextjs/server';

let cachedProxy: ReturnType<typeof lumoAuthMiddleware> | null = null;

function isConfigured(): boolean {
  const hasOrg = Boolean(
    process.env.NEXT_PUBLIC_LUMOAUTH_ORG_ID || process.env.NEXT_PUBLIC_LUMOAUTH_CUSTOM_DOMAIN,
  );
  return (
    hasOrg &&
    Boolean(process.env.NEXT_PUBLIC_LUMOAUTH_CLIENT_ID) &&
    Boolean(process.env.LUMOAUTH_SECRET && process.env.LUMOAUTH_SECRET.length >= 32)
  );
}

export default function proxy(req: NextRequest) {
  if (!isConfigured()) {
    return NextResponse.next();
  }
  if (!cachedProxy) {
    cachedProxy = lumoAuthMiddleware();
  }
  return cachedProxy(req);
}

export const config = {
  matcher: ['/((?!_next/static|_next/image).*)'],
};
