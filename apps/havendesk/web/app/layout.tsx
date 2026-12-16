import type { ReactNode } from 'react';
import './globals.css';

export const metadata = {
  title: 'Havendesk — LumoAuth Copilot Support Desk',
  description:
    'Support desk where Haven acts for representatives across two FastMCP servers and asks a person before it issues refunds of $100 or more.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        {children}
      </body>
    </html>
  );
}
