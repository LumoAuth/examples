import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { getConfigStatus } from '@/lib/config';
import { Providers } from './providers';
import './globals.css';

export const metadata: Metadata = {
  title: 'Concierge — Personal Travel & Calendar Assistant',
  description:
    'A mobile-first personal assistant that books travel and manages a calendar through your own accounts via LumoAuth.',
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
