// Sign in through the hosted page of your organization, with React.
//
//   cd sign-in/hosted-page/js/react && npm install && npm run dev
//
// Then open http://localhost:5173.
import { createRoot } from 'react-dom/client';
import { AuthCallback, LumoAuthProvider } from '@lumoauth/react';
import App from './App.jsx';

// The hosted page sends the browser back to this address with a code.
const callbackPath = '/auth/callback';

createRoot(document.getElementById('root')).render(
  <LumoAuthProvider
    domain={import.meta.env.LUMOAUTH_URL}
    orgId={import.meta.env.LUMOAUTH_ORG_ID}
    clientId={import.meta.env.LUMOAUTH_CLIENT_ID}
    redirectUri={window.location.origin + callbackPath}
  >
    {/* AuthCallback exchanges the code for tokens, then opens the start page. */}
    {window.location.pathname === callbackPath ? <AuthCallback afterSignInUrl="/" /> : <App />}
  </LumoAuthProvider>,
);
