import type { ReactNode } from 'react';
import { getConfigStatus } from '@/lib/config';
import { Providers } from './providers';
import './globals.css';

export const metadata = {
  title: 'Havendesk — LumoAuth Copilot Support Desk',
  description:
    'Support desk where Haven acts for representatives across two FastMCP servers and asks before issuing refunds of $100 or more.',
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
