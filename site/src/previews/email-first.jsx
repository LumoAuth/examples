import { useState } from 'react';
import { useAuth, useEmailFirst, useMagicLink } from '@lumoauth/react';

export default function EmailFirstSignIn() {
  const [email, setEmail] = useState('');
  const { signInWithRedirect } = useAuth();
  const { checkEmail, result, isLoading: isChecking, reset: resetCheck } = useEmailFirst();
  const { sendMagicLink, isSent, isLoading: isSending, error, reset: resetLink } = useMagicLink();

  const startOver = () => {
    resetCheck();
    resetLink();
  };

  // Step 3: the link is on its way.
  if (isSent) {
    return (
      <div className="la-card">
        <div className="la-card-header">
          <h2 className="la-card-title">Check your inbox</h2>
          <p className="la-card-subtitle">
            If {email} can sign in here, a link is on its way. It is valid for 15 minutes.
          </p>
        </div>
        <button type="button" className="la-btn la-btn-outline" onClick={startOver}>
          Use another address
        </button>
      </div>
    );
  }

  // Step 2: the methods that the organization offers.
  if (result) {
    return (
      <div className="la-card">
        <div className="la-card-header">
          <h2 className="la-card-title">Welcome</h2>
          <p className="la-card-subtitle">{email}</p>
        </div>
        {error && <div className="la-alert la-alert-error">{error}</div>}
        {result.magicLinkEnabled && (
          <button
            type="button"
            className="la-btn la-btn-primary"
            disabled={isSending}
            onClick={() => sendMagicLink(email)}
          >
            {isSending ? 'Sending…' : 'Email me a sign-in link'}
          </button>
        )}
        {(result.passkeyEnabled || result.passwordEnabled || !result.exists) && (
          <button
            type="button"
            className="la-btn la-btn-outline"
            style={{ marginTop: 8 }}
            onClick={() => signInWithRedirect()}
          >
            {result.passkeyEnabled ? 'Use a passkey or a password' : 'Continue to sign-in'}
          </button>
        )}
        <button type="button" className="la-btn la-btn-ghost" style={{ marginTop: 8 }} onClick={startOver}>
          Use another address
        </button>
      </div>
    );
  }

  // Step 1: the email address.
  return (
    <form
      className="la-card"
      onSubmit={(event) => {
        event.preventDefault();
        checkEmail(email);
      }}
    >
      <div className="la-card-header">
        <h2 className="la-card-title">Sign in</h2>
        <p className="la-card-subtitle">Enter your email address to continue.</p>
      </div>
      <div className="la-form-group">
        <label className="la-label" htmlFor="email-first-address">
          Email address
        </label>
        <input
          id="email-first-address"
          className="la-input"
          type="email"
          autoComplete="email"
          placeholder="you@example.com"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
      </div>
      <button type="submit" className="la-btn la-btn-primary" disabled={isChecking}>
        {isChecking ? 'Checking…' : 'Continue'}
      </button>
    </form>
  );
}
