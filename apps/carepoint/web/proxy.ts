// Replaces the access token before it expires. Next.js 16 runs this file before
// every page and route; LumoAuth rotates the refresh token, and only code like
// this can store the new session cookie.
import { lumoAuthMiddleware } from '@lumoauth/nextjs/server';
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { getConfigStatus, getLumoConfig } from '@/lib/config';

export default function proxy(request: NextRequest) {
  if (!getConfigStatus().ready) return NextResponse.next();
  return lumoAuthMiddleware(getLumoConfig())(request);
}

export const config = { matcher: ['/((?!_next/static|_next/image).*)'] };
