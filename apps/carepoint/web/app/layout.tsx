import type { ReactNode } from 'react';
import './globals.css';

export const metadata = {
  title: 'Carepoint: clinical records portal',
  description:
    'Clinical records portal where care team, shift, and hospital network attributes control access, with audited break-glass MFA overrides and GDPR Data Subject Request tooling.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
