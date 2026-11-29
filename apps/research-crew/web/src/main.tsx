import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { AuthCallback, LumoAuthProvider } from '@lumoauth/react';
import {
  AuthenticatedResearchCrewApp,
  UnconfiguredResearchCrewApp,
} from './App';
import './styles.css';

const domain = (import.meta.env.VITE_LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(
  /\/+$/,
  '',
);
const orgId = (import.meta.env.VITE_LUMOAUTH_ORG_ID || '').trim();
const clientId = (import.meta.env.VITE_LUMOAUTH_CLIENT_ID || '').trim();
const isCallback = window.location.pathname === '/callback';

function Root() {
  if (!orgId || !clientId) {
    return <UnconfiguredResearchCrewApp />;
  }

  return (
    <LumoAuthProvider
      domain={domain}
      orgId={orgId}
      clientId={clientId}
      redirectUri={`${window.location.origin}/callback`}
      scope="openid profile email offline_access documents:read warehouse:query reports:write"
      afterSignInUrl="/"
      afterSignOutUrl="/"
    >
      {isCallback ? (
        <main style={{ maxWidth: 520, margin: '4rem auto', padding: '0 1.5rem' }}>
          <AuthCallback
            afterSignInUrl="/"
            navigate={(url) => {
              window.history.replaceState({}, '', url);
              window.location.reload();
            }}
            loading={<p>Completing analyst sign-in…</p>}
            error={(message) => <p role="alert">Sign-in failed: {message}</p>}
          />
        </main>
      ) : (
        <AuthenticatedResearchCrewApp />
      )}
    </LumoAuthProvider>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
