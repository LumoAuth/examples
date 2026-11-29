import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { AuthCallback, LumoAuthProvider } from '@lumoauth/react';
import App from './App';
import { ConfigCheck } from './components/ConfigCheck';
import { getAppConfig } from './lib/config';
import './styles.css';

const config = getAppConfig();
const callbackPath = '/auth/callback';

function Root() {
  if (!config.isReady) {
    return <ConfigCheck config={config} />;
  }

  return (
    <LumoAuthProvider
      domain={config.lumoauthUrl}
      orgId={config.orgId}
      clientId={config.clientId}
      redirectUri={window.location.origin + callbackPath}
      scope="openid profile email"
    >
      {window.location.pathname === callbackPath ? (
        <AuthCallback afterSignInUrl="/" />
      ) : (
        <App config={config} />
      )}
    </LumoAuthProvider>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
