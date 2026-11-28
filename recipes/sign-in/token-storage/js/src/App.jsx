// One page: the choice of store, the session, and what a script on the page
// can read from web storage.
import { useEffect, useState } from 'react';
import { SignedIn, SignedOut, SignInButton, SignOutButton, useLumoAuth, useSession, useUser } from '@lumoauth/react';

export default function App({ choice, onChange }) {
  return (
    <main>
      <h1>Choose where tokens are stored</h1>
      <p>
        <label>
          Tokens kept in{' '}
          <select value={choice.store} onChange={(e) => onChange({ store: e.target.value })}>
            <option value="sessionStorage">sessionStorage</option>
            <option value="localStorage">localStorage</option>
            <option value="memory">memory</option>
          </select>
        </label>{' '}
        <label>
          <input type="checkbox" checked={choice.crossTab} onChange={(e) => onChange({ crossTab: e.target.checked })} />
          Share the session between tabs (crossTab)
        </label>
      </p>
      <SignedOut>
        <p>Nobody is signed in.</p>
        <SignInButton />
      </SignedOut>
      <SignedIn>
        <Session />
      </SignedIn>
      <WebStorage />
    </main>
  );
}

function Session() {
  const user = useUser();
  const { getToken } = useSession();
  const client = useLumoAuth();
  const [tail, setTail] = useState('');
  const [answer, setAnswer] = useState('');

  useEffect(() => {
    // The callback path has done its work: show the start address again.
    if (window.location.pathname === '/auth/callback') window.history.replaceState(null, '', '/');
    // getToken() returns the access token of this tab, renewed first when it
    // is about to expire. The end of it shows when another tab renewed it.
    const timer = setInterval(async () => setTail((await getToken())?.slice(-6) ?? ''), 1000);
    return () => clearInterval(timer);
  }, [getToken]);

  async function callApi() {
    const info = await client.auth.getUserInfo(await getToken());
    setAnswer(`UserInfo answered for ${info.email}`);
  }

  return (
    <>
      <p>Signed in as {user?.email ?? '…'}</p>
      <p>Access token: …{tail}</p>
      <button type="button" onClick={callApi}>Call the API</button> <SignOutButton />
      <p>{answer}</p>
    </>
  );
}

// What any script on this origin can read, an injected one included.
function WebStorage() {
  const [found, setFound] = useState('');
  useEffect(() => {
    const read = () => {
      const has = (store) => (store.getItem('lumoauth_tokens') ? 'the tokens' : 'nothing');
      setFound(`sessionStorage: ${has(sessionStorage)} · localStorage: ${has(localStorage)}`);
    };
    read();
    const timer = setInterval(read, 1000);
    return () => clearInterval(timer);
  }, []);
  return <p>In web storage: {found}</p>;
}
