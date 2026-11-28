// Choose where the browser SDK keeps the tokens, and whether the tabs of the
// app share one session.
//
//   cd sign-in/token-storage/js && npm install && npm run dev
//
// Then open http://localhost:5173 in two tabs.
import { createRoot } from 'react-dom/client';
import { LumoAuthProvider } from '@lumoauth/react';
import { localStorageAdapter, memoryStorageAdapter, sessionStorageAdapter } from '@lumoauth/client';
import App from './App.jsx';

// The three stores that need no server of your own.
const stores = {
  sessionStorage: sessionStorageAdapter,
  localStorage: localStorageAdapter,
  memory: memoryStorageAdapter,
};

// The choice is a setting of this demo, not of the SDK. It is kept under its
// own key, so that every tab of the app uses the same store.
const saved = JSON.parse(localStorage.getItem('demo-token-store') ?? '{}');
const choice = { store: stores[saved.store] ? saved.store : 'sessionStorage', crossTab: saved.crossTab ?? true };
const change = (next) => {
  localStorage.setItem('demo-token-store', JSON.stringify({ ...choice, ...next }));
  window.location.reload();
};

createRoot(document.getElementById('root')).render(
  <LumoAuthProvider
    domain={import.meta.env.LUMOAUTH_URL}
    orgId={import.meta.env.LUMOAUTH_ORG_ID}
    clientId={import.meta.env.LUMOAUTH_CLIENT_ID}
    redirectUri={window.location.origin + '/auth/callback'}
    // Where the tokens are kept. The default is sessionStorage.
    storage={stores[choice.store]()}
    // With crossTab on (the default), a sign-in, a refresh or a sign-out in
    // one tab reaches the other open tabs, and only one tab refreshes at a time.
    crossTab={choice.crossTab}
  >
    {/* The app renders on the callback path too. The provider exchanges the
        code on any page, without a reload, so the memory store keeps the
        tokens. AuthCallback would reload the page and empty that store. */}
    <App choice={choice} onChange={change} />
  </LumoAuthProvider>,
);
