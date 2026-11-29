// Coretable root Server Component.
//
// 1. Checks first-run configuration and renders ConfigCheck with Portal links
//    when any required environment variable is missing.
// 2. Reads the sealed httpOnly session via `auth()` from `@lumoauth/nextjs/server`
//    with no network round-trip, rendering LandingView when signed out and
//    WorkspaceApp when signed in.

import { auth } from '@lumoauth/nextjs/server';
import { ConfigCheck } from '@/components/ConfigCheck';
import { LandingView } from '@/components/LandingView';
import { WorkspaceApp } from '@/components/WorkspaceApp';
import { getPublicConfig } from '@/lib/config';
import { decodeJwt } from '@/lib/jwt';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const config = getPublicConfig();

  if (!config.configured) {
    return <ConfigCheck config={config} />;
  }

  const session = await auth();
  if (!session.isSignedIn) {
    return <LandingView config={config} />;
  }

  const decoded = decodeJwt(session.getToken());
  const email = typeof decoded?.payload?.email === 'string' ? decoded.payload.email : null;

  return <WorkspaceApp config={config} initialUserEmail={email} />;
}
