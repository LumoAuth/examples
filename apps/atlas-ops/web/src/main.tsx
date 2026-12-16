import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { LumoAuthProvider } from '@lumoauth/react';
import App from './App';
import { MissingConfig, type MissingSetting } from './components/MissingConfig';
import './styles.css';

const domain = (import.meta.env.VITE_LUMOAUTH_DOMAIN || 'https://app.lumoauth.dev').replace(/\/+$/, '');
const orgId = import.meta.env.VITE_LUMOAUTH_ORG_ID?.trim();
const clientId = import.meta.env.VITE_LUMOAUTH_CLIENT_ID?.trim();

const missing: MissingSetting[] = [];
if (!orgId) {
  missing.push({
    name: 'LUMOAUTH_ORG_ID',
    reason: 'The slug of your organization. It is part of the portal address, for example northwind-labs.',
    href: domain,
    linkLabel: 'Open LumoAuth',
  });
}
if (!clientId) {
  missing.push({
    name: 'CONSOLE_CLIENT_ID',
    reason: 'The client ID of the application "Atlas Ops Fleet Console". `npm run seed` creates it and prints the ID.',
    href: `${domain}/orgs/${orgId ?? ''}/portal/clients`,
    linkLabel: 'Open the applications',
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {missing.length > 0 ? (
      <MissingConfig missing={missing} />
    ) : (
      <LumoAuthProvider
        domain={domain}
        orgId={orgId!}
        clientId={clientId!}
        redirectUri={`${window.location.origin}/auth/callback`}
        afterSignInUrl="/"
        afterSignOutUrl="/"
      >
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </LumoAuthProvider>
    )}
  </StrictMode>,
);
