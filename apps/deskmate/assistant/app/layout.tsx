import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Deskmate — Northwind Labs Enterprise Assistant',
  description:
    'Enterprise chat assistant reaching a second company app through LumoAuth Cross App Access (ID-JAG) with no consent screen.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
