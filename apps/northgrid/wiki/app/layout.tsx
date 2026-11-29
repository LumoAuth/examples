import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: 'Northgrid Wiki — Enterprise OIDC SSO on LumoAuth',
  description:
    'Internal company wiki signed in through LumoAuth with directory authentication, Single Logout, and live JWKS signing key inspection.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
