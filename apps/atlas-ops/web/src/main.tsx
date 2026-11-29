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
    name: 'VITE_LUMOAUTH_ORG_ID',
    reason: 'Your LumoAuth organization slug (for example, northwind-labs).',
    portalPath: '',
    portalLabel: 'Open organization settings',
  });
}
if (!clientId) {
  missing.push({
    name: 'VITE_LUMOAUTH_CLIENT_ID',
    reason: 'Public OAuth SPA client ID for the Fleet Console. Printed by `npm run seed`.',
    portalPath: 'applications',
    portalLabel: 'Open Applications in portal',
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {missing.length > 0 ? (
      <MissingConfig domain={domain} orgId={orgId} missing={missing} />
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
