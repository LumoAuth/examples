import type { ReactNode } from 'react';
import { getConfigStatus } from '@/lib/config';
import { ConfigCheck } from '@/components/ConfigCheck';
import { SiteHeader } from '@/components/SiteHeader';
import { Providers } from './providers';
import './globals.css';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Sundry — Passwordless Retail Storefront with LumoAuth',
  description:
    'A retail shop where a guest checks out with a magic link, links orders without a form, and unlocks passkeys, progressive profiling, and adaptive MFA.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  const status = getConfigStatus();
  return (
    <html lang="en">
      <body>
        <Providers configured={status.ready}>
          <SiteHeader configured={status.ready} />
          {status.ready ? children : <ConfigCheck status={status} />}
        </Providers>
      </body>
    </html>
  );
}
