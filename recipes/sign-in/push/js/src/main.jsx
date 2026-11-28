// Sign in with a push to the LumoAuth app on the hosted page, and add the app from your app.
//
//   cd sign-in/push/js && npm install && npm run dev
//
// Then open http://localhost:5173.
import { createRoot } from 'react-dom/client';
import { AuthCallback, LumoAuthProvider } from '@lumoauth/react';
import App from './App.jsx';

const callbackPath = '/auth/callback';

createRoot(document.getElementById('root')).render(
  <LumoAuthProvider
    domain={import.meta.env.LUMOAUTH_URL}
    orgId={import.meta.env.LUMOAUTH_ORG_ID}
    clientId={import.meta.env.LUMOAUTH_CLIENT_ID}
    redirectUri={window.location.origin + callbackPath}
  >
    {window.location.pathname === callbackPath ? <AuthCallback afterSignInUrl="/" /> : <App />}
  </LumoAuthProvider>,
);
