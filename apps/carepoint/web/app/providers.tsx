'use client';

import type { ReactNode } from 'react';
import { LumoAuthNextProvider } from '@lumoauth/nextjs';

export function Providers({
  children,
  configured,
}: {
  children: ReactNode;
  configured: boolean;
}) {
  const orgId = process.env.NEXT_PUBLIC_LUMOAUTH_ORG_ID;
  const clientId = process.env.NEXT_PUBLIC_LUMOAUTH_CLIENT_ID;
  const domain = process.env.NEXT_PUBLIC_LUMOAUTH_DOMAIN;

  if (!configured || !orgId || !clientId) {
    return <>{children}</>;
  }

  return (
    <LumoAuthNextProvider domain={domain} orgId={orgId} clientId={clientId} basePath="/api/auth">
      {children}
    </LumoAuthNextProvider>
  );
}
