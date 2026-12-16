'use client';

import * as React from 'react';
import { HowThisWorks } from '@/components/HowThisWorks';
import type { WikiStatusPayload } from '@/lib/types';

interface WikiAppProps {
  initialStatus: WikiStatusPayload;
}

const RUNBOOKS = [
  {
    id: 'directory-mfa',
    category: 'Identity',
    title: 'Directory sign-in & second-factor policy',
    summary:
      'Employee passwords are verified against OpenLDAP over LDAPS. LumoAuth enforces the organization MFA policy (passkey or TOTP) immediately after directory authentication.',
    owner: 'Ada Lindholm (IT Administrators)',
  },
  {
    id: 'saml-erp',
    category: 'SSO',
    title: 'Legacy ERP SAML 2.0 assertion contract',
    summary:
      'Northgrid ERP initiates signed SAML 2.0 AuthnRequests to LumoAuth. LumoAuth returns RSA-SHA256 signed assertions carrying email, displayName, givenName, and sn without a second password prompt.',
    owner: 'Omar Hassan (Finance)',
  },
  {
    id: 'key-rotation',
    category: 'Security',
    title: 'Zero-downtime signing key rotation & KMS',
    summary:
      'Signing keys are rotated in the LumoAuth Portal (or stored in AWS KMS, Google Cloud KMS, or Azure Key Vault). Previous public keys remain in JWKS during the 24-hour grace period.',
    owner: 'Ada Lindholm (Security)',
  },
  {
    id: 'leaver-offboarding',
    category: 'Compliance',
    title: 'Same-day HRIS leaver offboarding via Outbound SCIM',
    summary:
      'When HR marks an employee terminated, LumoAuth blocks the account, revokes active sessions and OIDC tokens, and pushes SCIM active=false to Northgrid ERP.',
    owner: 'Tessa Brooks (Operations)',
  },
];

export function WikiApp({ initialStatus }: WikiAppProps) {
  const [status, setStatus] = React.useState<WikiStatusPayload>(initialStatus);
  const [refreshing, setRefreshing] = React.useState(false);
  const [selectedRunbook, setSelectedRunbook] = React.useState(RUNBOOKS[0].id);

  async function refreshStatus() {
    setRefreshing(true);
    try {
      const res = await fetch('/api/status', { cache: 'no-store' });
      if (res.ok) {
        const next = (await res.json()) as WikiStatusPayload;
        setStatus(next);
      }
    } finally {
      setRefreshing(false);
    }
  }

  const activeBook = RUNBOOKS.find((b) => b.id === selectedRunbook) ?? RUNBOOKS[0];

  return (
    <div className="app-frame">
      <header className="topbar">
        <div>
          <div className="brand-row">
            <span className="brand-mark">NG</span>
            <div>
              <h1>Northgrid Wiki</h1>
              <p className="top-sub">Internal engineering &amp; operations handbook · OpenID Connect SSO</p>
            </div>
          </div>
        </div>
        <div className="top-actions">
          <a href={status.erp.url} target="_blank" rel="noreferrer" className="btn btn-secondary">
            Open Northgrid ERP (SAML 2.0) ↗
          </a>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={refreshStatus}
            disabled={refreshing}
          >
            {refreshing ? 'Refreshing…' : 'Refresh JWKS & status'}
          </button>
          {status.isSignedIn ? (
            <form action="/api/auth/logout" method="post" style={{ display: 'inline' }}>
              <button type="submit" className="btn btn-danger">
                Sign out of LumoAuth
              </button>
            </form>
          ) : (
            <a href="/api/auth/login" className="btn btn-primary">
              Sign in with LumoAuth
            </a>
          )}
        </div>
      </header>

      <main className="workspace-grid">
        <div className="main-column">
          {status.revokedByBackchannel && (
            <section className="card alert-card">
              <h2>Signed out via Back-Channel Logout</h2>
              <p>
                LumoAuth delivered a signed OIDC <code>logout+jwt</code> notification ending this
                Wiki session (for example after SAML Single Logout in Northgrid ERP or account
                deactivation). Sign in again to start a fresh session.
              </p>
              <p style={{ marginTop: 10 }}>
                <a href="/api/auth/login" className="btn btn-primary">
                  Sign in again
                </a>
              </p>
            </section>
          )}

          {/* Identity & Single Sign-On status */}
          <section className="card">
            <div className="card-head">
              <h2>Employee Session &amp; Cross-App SSO</h2>
              <span className={`pill ${status.isSignedIn ? 'ok' : ''}`}>
                {status.isSignedIn ? 'Signed in via LumoAuth' : 'Signed out'}
              </span>
            </div>

            {status.isSignedIn && status.user ? (
              <>
                <div className="identity-grid">
                  <div className="stat-tile">
                    <span className="stat-label">Employee</span>
                    <strong>{status.user.name || status.user.email || status.user.sub}</strong>
                    <span className="muted mono">{status.user.email || status.user.sub}</span>
                  </div>
                  <div className="stat-tile">
                    <span className="stat-label">Token signing key (kid)</span>
                    <strong className="mono">{status.tokenKid || 'opaque'}</strong>
                    <span className="muted">
                      {status.tokenVerifiedByJwks ? 'Verified against live JWKS' : 'Active session'}
                    </span>
                  </div>
                  <div className="stat-tile">
                    <span className="stat-label">Signed in at (auth_time)</span>
                    <strong className="mono">
                      {status.user.signedInAt?.slice(0, 19).replace('T', ' ') ?? 'n/a'}
                    </strong>
                    <span className="muted">A later logout token ends this session</span>
                  </div>
                </div>

                <div className="callout" style={{ marginTop: 14 }}>
                  <strong>Try Single Sign-On &amp; Single Logout:</strong> open{' '}
                  <a href={status.erp.url} target="_blank" rel="noreferrer" className="link-inline">
                    Northgrid ERP ({status.erp.url}) →
                  </a>{' '}
                  and click <strong>Sign in via LumoAuth (SAML 2.0)</strong>. LumoAuth reuses this
                  session without asking for your password again. Then sign out in the ERP: LumoAuth
                  ends its session and sends this Wiki a logout token.
                </div>
              </>
            ) : (
              <div>
                <p className="muted">
                  Sign in once with a Northgrid directory account (Ada Lindholm, Omar Hassan, or
                  Tessa Brooks). After passing LDAP password verification and MFA, both the Wiki
                  (OpenID Connect) and the ERP (SAML 2.0) recognize your session.
                </p>
                <div className="btn-row">
                  <a href="/api/auth/login" className="btn btn-primary">
                    Sign in with LumoAuth (OIDC + PKCE)
                  </a>
                  <a href={status.erp.url} target="_blank" rel="noreferrer" className="btn btn-secondary">
                    Open ERP (SAML 2.0) ↗
                  </a>
                </div>
              </div>
            )}
          </section>

          {/* Active JWKS signing keys & zero-downtime rotation */}
          <section className="card">
            <div className="card-head">
              <div>
                <h2>Active Signing Keys (JWKS)</h2>
                <p className="muted">
                  Published live at{' '}
                  <code className="mono">{status.discovery?.jwksUri || '/.well-known/jwks.json'}</code>
                </p>
              </div>
              <div className="badge-row">
                {status.rotationOverlapActive && (
                  <span className="pill accent">Rotation grace overlap ({status.jwksKeys.length} keys)</span>
                )}
                <a
                  href={status.portalLinks.signingKeys}
                  target="_blank"
                  rel="noreferrer"
                  className="btn btn-secondary"
                >
                  Rotate key in Portal ↗
                </a>
              </div>
            </div>

            {status.jwksKeys.length === 0 ? (
              <p className="muted">No public signing keys returned from JWKS yet.</p>
            ) : (
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Key ID (kid)</th>
                    <th>Algorithm</th>
                    <th>Type</th>
                    <th>Session match</th>
                  </tr>
                </thead>
                <tbody>
                  {status.jwksKeys.map((key) => (
                    <tr key={key.kid}>
                      <td className="mono">{key.kid}</td>
                      <td className="mono">{key.alg}</td>
                      <td className="mono">{key.kty}</td>
                      <td>
                        {key.matchesSessionToken ? (
                          <span className="pill ok">Signed current token</span>
                        ) : (
                          <span className="pill">Published in JWKS</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <p className="muted" style={{ marginTop: 10 }}>
              Rotate the signing key in the LumoAuth Portal, then click{' '}
              <strong>Refresh JWKS &amp; status</strong>. Both the retiring key and the new primary
              key stay published during the grace period so active Wiki sessions verify with no
              downtime.
            </p>
          </section>

          {/* Internal Northgrid runbooks */}
          <section className="card">
            <div className="card-head">
              <h2>Internal Architecture Runbooks</h2>
              <span className="pill">{RUNBOOKS.length} pages</span>
            </div>
            <div className="runbook-layout">
              <ul className="runbook-nav">
                {RUNBOOKS.map((book) => (
                  <li key={book.id}>
                    <button
                      type="button"
                      className={`runbook-btn ${book.id === activeBook.id ? 'is-active' : ''}`}
                      onClick={() => setSelectedRunbook(book.id)}
                    >
                      <span className="runbook-cat">{book.category}</span>
                      <span>{book.title}</span>
                    </button>
                  </li>
                ))}
              </ul>
              <article className="runbook-article">
                <div className="eyebrow">{activeBook.category}</div>
                <h3>{activeBook.title}</h3>
                <p>{activeBook.summary}</p>
                <p className="muted" style={{ marginTop: 12 }}>
                  Maintained by <strong>{activeBook.owner}</strong>
                </p>
              </article>
            </div>
          </section>

          {/* Sibling ERP SCIM & Back-Channel Logout feed */}
          <section className="card">
            <div className="card-head">
              <h2>Downstream ERP Provisioning &amp; Single Logout Feed</h2>
              <span className={`pill ${status.erp.reachable ? 'ok' : ''}`}>
                {status.erp.reachable ? 'ERP reachable' : 'ERP offline'}
              </span>
            </div>

            {status.erp.scimUsers.length > 0 ? (
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Provisioned employee</th>
                    <th>ERP SCIM status</th>
                    <th>Updated</th>
                  </tr>
                </thead>
                <tbody>
                  {status.erp.scimUsers.map((u) => (
                    <tr key={u.id}>
                      <td>
                        <strong>{u.displayName}</strong>
                        <div className="muted mono">{u.userName}</div>
                      </td>
                      <td>
                        <span className={`pill ${u.active ? 'ok' : 'err'}`}>
                          {u.active ? 'Active' : 'Deactivated (Leaver)'}
                        </span>
                      </td>
                      <td className="mono muted">{u.lastModified.slice(0, 19).replace('T', ' ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : !status.isSignedIn ? (
              <p className="muted">Sign in to see the provisioned employees and the logout tokens.</p>
            ) : (
              <p className="muted">
                No Outbound SCIM deliveries logged in Northgrid ERP yet. Run{' '}
                <code>npm run leaver:deactivate</code> to block Omar Hassan in LumoAuth and watch
                him flip to deactivated across both apps.
              </p>
            )}

            {status.backchannelLogouts.length > 0 && (
              <div style={{ marginTop: 14 }}>
                <h3 className="sub-heading">Recent OIDC Back-Channel Logout Tokens</h3>
                <ul className="log-list">
                  {status.backchannelLogouts.slice(0, 5).map((ev, idx) => (
                    <li key={`${ev.at}-${idx}`} className="mono">
                      {ev.at.slice(11, 19)} · sid={ev.sid || 'all'} · sub={ev.sub || 'n/a'}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        </div>

        <HowThisWorks steps={status.steps} />
      </main>
    </div>
  );
}
