// Show and hide UI by permission, relationship and attribute policy, with React.
//
//   cd authorization/show-and-hide-ui/js && npm install && npm run dev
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
    // The attribute policy check needs abac:read.
    scope="openid profile email abac:read"
  >
    {window.location.pathname === callbackPath ? <AuthCallback afterSignInUrl="/" /> : <App />}
  </LumoAuthProvider>,
);
