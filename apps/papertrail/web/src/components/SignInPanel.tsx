import * as React from 'react';
import { KeyRound, Mail, ShieldCheck } from 'lucide-react';
import { useAuth, useEmailFirst, useMagicLink } from '@lumoauth/react';
import type { PersonDirectoryEntry } from '../lib/api';

interface SignInPanelProps {
  apiAudience: string;
  people: PersonDirectoryEntry[];
  guestDocId?: string | null;
}

/**
 * Combines LumoAuth email-first discovery (`useEmailFirst`), passwordless
 * magic links (`useMagicLink`), and hosted PKCE sign-in with passkeys & social
 * providers (`signInWithRedirect({ resource })`).
 */
export function SignInPanel({ apiAudience, people, guestDocId }: SignInPanelProps) {
  const [email, setEmail] = React.useState('');
  const { signInWithRedirect } = useAuth();
  const { checkEmail, result, isLoading: checkingEmail, reset: resetEmail } = useEmailFirst();
  const {
    sendMagicLink,
    isLoading: sendingLink,
    isSent,
    error: magicError,
    errorCode,
    reset: resetMagic,
  } = useMagicLink();

  async function handleEmailSubmit(event: React.FormEvent) {
    event.preventDefault();
    const methods = await checkEmail(email.trim());
    if (!methods.exists) {
      signInWithRedirect({ loginHint: email.trim(), resource: apiAudience });
    }
  }

  function handleReset() {
    resetEmail();
    resetMagic();
  }

  const returnTarget = guestDocId
    ? `${window.location.origin}/?doc=${encodeURIComponent(guestDocId)}&guest=1`
    : undefined;

  return (
    <main className="center-shell">
      <section className="card">
        <div className="card-header">
          <div>
            <span className="badge badge-accent">Northwind Labs · Papertrail</span>
            <h1 style={{ margin: '0.4rem 0 0', fontSize: '1.4rem' }}>
              Sign in to your documents
            </h1>
          </div>
          <ShieldCheck size={22} aria-hidden="true" />
        </div>

        <div className="card-body stack-md">
          {guestDocId && (
            <div className="callout callout-ok">
              <strong>Shared document link:</strong> Sign in with your guest email magic link below
              to open <code>document:{guestDocId}</code>.
            </div>
          )}

          <p className="muted" style={{ margin: 0 }}>
            Every folder and document in Papertrail checks LumoAuth Zanzibar relationships before
            answering. Sign in with a passkey, password, social provider, or a magic link.
          </p>

          <div className="row-wrap">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => signInWithRedirect({ resource: apiAudience })}
            >
              <KeyRound size={15} aria-hidden="true" />
              Sign in with passkey or password (PKCE)
            </button>
          </div>

          <hr style={{ border: 0, borderTop: '1px solid var(--border)', margin: '0.25rem 0' }} />

          <div className="stack-sm">
            <strong style={{ fontSize: '0.9rem' }}>Email-first &amp; guest magic link</strong>

            {isSent ? (
              <div className="callout callout-ok stack-sm">
                <p style={{ margin: 0 }}>
                  If <strong>{email}</strong> belongs to an account in this organization, a
                  single-use sign-in link is on its way. Open it in this browser to continue.
                </p>
                <button type="button" className="btn btn-sm" onClick={handleReset}>
                  Use another email address
                </button>
              </div>
            ) : !result?.exists ? (
              <form onSubmit={handleEmailSubmit} className="stack-sm">
                <div className="form-field" style={{ marginBottom: 0 }}>
                  <label htmlFor="email-first-input">Work or guest email address</label>
                  <input
                    id="email-first-input"
                    type="email"
                    required
                    placeholder="maya.chen@northwind-labs.example"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </div>
                <div className="row-wrap">
                  <button type="submit" className="btn" disabled={checkingEmail}>
                    <Mail size={15} aria-hidden="true" />
                    {checkingEmail ? 'Checking organization methods…' : 'Continue with email'}
                  </button>
                </div>
              </form>
            ) : (
              <div className="callout stack-sm">
                <div style={{ fontSize: '0.84rem' }}>
                  Organization methods for <strong>{email}</strong>:{' '}
                  <span className={`badge ${result.magicLinkEnabled ? 'badge-ok' : ''}`}>
                    magic link: {result.magicLinkEnabled ? 'on' : 'off'}
                  </span>{' '}
                  <span className={`badge ${result.passkeyEnabled ? 'badge-ok' : ''}`}>
                    passkey: {result.passkeyEnabled ? 'on' : 'off'}
                  </span>{' '}
                  <span className={`badge ${result.passwordEnabled ? 'badge-ok' : ''}`}>
                    password: {result.passwordEnabled ? 'on' : 'off'}
                  </span>
                </div>
                <div className="row-wrap">
                  {result.magicLinkEnabled && (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={sendingLink}
                      onClick={() => void sendMagicLink(email.trim(), returnTarget)}
                    >
                      <Mail size={14} aria-hidden="true" />
                      {sendingLink ? 'Sending link…' : 'Email me a sign-in link'}
                    </button>
                  )}
                  {(result.passkeyEnabled || result.passwordEnabled) && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() =>
                        signInWithRedirect({ loginHint: email.trim(), resource: apiAudience })
                      }
                    >
                      <KeyRound size={14} aria-hidden="true" />
                      Use passkey or password on hosted page
                    </button>
                  )}
                  <button type="button" className="btn btn-sm btn-ghost" onClick={handleReset}>
                    Change address
                  </button>
                </div>
                {magicError && (
                  <p role="alert" style={{ margin: 0, color: 'var(--err-fg)', fontSize: '0.82rem' }}>
                    Could not send magic link: {errorCode ?? magicError}
                  </p>
                )}
              </div>
            )}
          </div>

          {people.length > 0 && (
            <div className="callout" style={{ display: 'grid', gap: '0.4rem' }}>
              <strong style={{ fontSize: '0.84rem' }}>Seeded walkthrough personas</strong>
              <div className="row-wrap">
                {people.map((person) => (
                  <button
                    key={person.key}
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      handleReset();
                      setEmail(person.email);
                    }}
                  >
                    {person.name} ({person.role})
                  </button>
                ))}
              </div>
              <span className="muted" style={{ fontSize: '0.78rem' }}>
                Click a persona to pre-fill their email address. To try passkey sign-in, enroll a
                passkey on your LumoAuth Account Security page after signing in.
              </span>
            </div>
          )}
        </div>
      </section>
    </main>
  );
}
