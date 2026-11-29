import type { ReactNode } from 'react';
import { getConfigStatus } from '@/lib/config';
import { Providers } from './providers';
import './globals.css';

export const metadata = {
  title: 'Carepoint — Clinical Records Portal (LumoAuth ABAC & GDPR)',
  description:
    'Clinical records portal where care team, shift, and hospital network attributes control access, with audited break-glass MFA overrides and GDPR Data Subject Request tooling.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  const status = getConfigStatus();
  return (
    <html lang="en">
      <body>
        <Providers configured={status.ready}>{children}</Providers>
      </body>
    </html>
  );
}
