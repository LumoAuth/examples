// A sign-in card of your own: the email address first, then a link by email.
//
//   cd sign-in/email-first-and-magic-link/js && npm install && npm run dev
//
// Then open http://localhost:5173.
import { createRoot } from 'react-dom/client';
import { AuthCallback, LumoAuthProvider } from '@lumoauth/react';
import App from './App.jsx';

const callbackPath = '/auth/callback';

// The provider also finishes the sign-in when the person comes back from the
// link in the email: it starts the redirect to LumoAuth, which shows no form.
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
