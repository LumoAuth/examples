import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { LumoAuthProvider } from '@lumoauth/react';
import App from './App';

const domain = import.meta.env.VITE_LUMOAUTH_DOMAIN || 'https://app.lumoauth.dev';
const orgId = import.meta.env.VITE_LUMOAUTH_ORG_ID;
const clientId = import.meta.env.VITE_LUMOAUTH_CLIENT_ID;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {!orgId || !clientId ? (
      <main style={{ maxWidth: 640, margin: '3rem auto', fontFamily: 'system-ui, sans-serif' }}>
        <h1>Missing LumoAuth settings</h1>
        <p>
          Copy <code>.env.example</code> to <code>.env</code> and set{' '}
          <code>VITE_LUMOAUTH_ORG_ID</code> and <code>VITE_LUMOAUTH_CLIENT_ID</code>.
        </p>
      </main>
    ) : (
      <LumoAuthProvider
        domain={domain}
        orgId={orgId}
        clientId={clientId}
        redirectUri={`${window.location.origin}/auth/callback`}
        afterSignInUrl="/dashboard"
        afterSignOutUrl="/"
      >
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </LumoAuthProvider>
    )}
  </StrictMode>,
);
