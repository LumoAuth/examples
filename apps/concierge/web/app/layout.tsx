import type { ReactNode } from 'react';
import './globals.css';

export const metadata = {
  title: 'Concierge',
  description: 'A travel assistant that uses your own accounts and buys nothing without your approval.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
