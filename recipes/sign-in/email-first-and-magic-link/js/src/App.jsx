// The card: ask for the address, show the methods, send the link.
import { useState } from 'react';
import { SignedIn, SignedOut, SignOutButton, useAuth, useEmailFirst, useMagicLink, useUser } from '@lumoauth/react';

export default function App() {
  const user = useUser();
  return (
    <main>
      <h1>Email-first sign-in</h1>
      <SignedOut>
        <SignInCard />
      </SignedOut>
      <SignedIn>
        <p>{user ? `Signed in as ${user.email}` : 'Loading the profile…'}</p>
        <SignOutButton />
      </SignedIn>
    </main>
  );
}

function SignInCard() {
  const [email, setEmail] = useState('');
  const { checkEmail, result, isLoading, reset } = useEmailFirst();
  const { sendMagicLink, isSent, error, errorCode } = useMagicLink();
  const { signInWithRedirect } = useAuth();

  // Step 1: ask which methods the organization offers. The answer is the
  // same for every address.
  async function submitEmail(event) {
    event.preventDefault();
    const methods = await checkEmail(email);
    // exists is false only when the check was not available. Use the hosted page then.
    if (!methods.exists) signInWithRedirect();
  }

  if (!result?.exists) {
    return (
      <form onSubmit={submitEmail}>
        <label>
          Email address <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} required />
        </label>
        <button type="submit" disabled={isLoading}>Continue</button>
      </form>
    );
  }

  // Step 3: the server accepted the request. It does not say whether the
  // address has an account, so the message does not say it either.
  if (isSent) return <p>If this address can sign in here, a link is on its way.</p>;

  // Step 2: one button for each method.
  const yesNo = (flag) => (flag ? 'yes' : 'no');
  return (
    <>
      <p>
        Methods of the organization: magic link {yesNo(result.magicLinkEnabled)}, passkey {yesNo(result.passkeyEnabled)},
        password {yesNo(result.passwordEnabled)}
      </p>
      {result.magicLinkEnabled && (
        <button type="button" onClick={() => sendMagicLink(email)}>Email me a sign-in link</button>
      )}
      {/* A password and a passkey are parts of the hosted page. */}
      {(result.passwordEnabled || result.passkeyEnabled) && (
        <button type="button" onClick={() => signInWithRedirect()}>Use a password or a passkey</button>
      )}
      {error && <p role="alert">The link was not sent: {errorCode ?? error}</p>}
      <button type="button" onClick={reset}>Use another address</button>
    </>
  );
}
