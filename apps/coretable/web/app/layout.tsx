import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Coretable — B2B Project Workspaces on LumoAuth',
  description:
    'Multi-customer B2B SaaS project workspace demonstrating customer organizations, SAML & OIDC SSO, SCIM provisioning, self-service admin portal, and signed webhooks.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
