// A header with the user button, and a settings list that links to the
// hosted account pages. Your app builds none of these pages.
import { SignedIn, SignedOut, SignInButton, UserButton, useAuth, useUser } from '@lumoauth/react';

// The account pages are not below /orgs/{organization}: the session at
// LumoAuth says which account to show.
const accountPages = [
  ['/account/profile', 'Personal info', 'Name, email address, language and time zone'],
  ['/account/security', 'Sign-in & security', 'Password, passkeys, two-step verification and recovery codes'],
  ['/account/sessions', 'Your devices', 'Where the account is signed in, with a sign-out button for each device'],
  ['/account/consents', 'Authorized apps', 'The apps that may use the account'],
  ['/account/my-agents', 'AI agents acting for you', 'The agents that hold access for the person'],
  ['/account/connections', 'Accounts agents can use', 'The outside accounts that agents may use'],
  ['/account/privacy', 'Privacy & data', 'Data download, consent history and account deletion'],
];

export default function App() {
  return (
    <main>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <strong>Acme</strong>
        {/* The menu of the user button has "Manage account", which opens
            /account/profile, and "Sign out". */}
        <UserButton showName afterSignOutUrl="/" />
      </header>
      <SignedOut>
        <p>Nobody is signed in.</p>
        <SignInButton />
      </SignedOut>
      <SignedIn>
        <Settings />
      </SignedIn>
    </main>
  );
}

function Settings() {
  const user = useUser();
  // config.domain is the LumoAuth host, or the custom domain of the
  // organization when the provider has one.
  const { config } = useAuth();

  return (
    <>
      <h1>Settings</h1>
      <p>Signed in as {user?.displayName}</p>
      <ul>
        {accountPages.map(([path, title, text]) => (
          <li key={path}>
            {/* A new tab keeps your app open: the account pages have no link back. */}
            <a href={config.domain + path} target="_blank" rel="noreferrer">
              {title}
            </a>
            : {text}
          </li>
        ))}
      </ul>
    </>
  );
}
