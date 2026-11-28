// A profile page in your own layout, with React.
//
//   cd accounts/profile-page/js && npm install && npm run dev
//
// Then open http://localhost:5173.
import { createRoot } from 'react-dom/client';
import { AuthCallback, LumoAuthProvider } from '@lumoauth/react';
import ProfilePage from './ProfilePage.jsx';

const callbackPath = '/auth/callback';

createRoot(document.getElementById('root')).render(
  <LumoAuthProvider
    domain={import.meta.env.LUMOAUTH_URL}
    orgId={import.meta.env.LUMOAUTH_ORG_ID}
    clientId={import.meta.env.LUMOAUTH_CLIENT_ID}
    redirectUri={window.location.origin + callbackPath}
  >
    {window.location.pathname === callbackPath ? <AuthCallback afterSignInUrl="/" /> : <ProfilePage />}
  </LumoAuthProvider>,
);
