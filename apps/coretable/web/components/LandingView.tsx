'use client';

import * as React from 'react';
import { HowThisWorks } from './HowThisWorks';
import type { PublicConfigStatus } from '@/lib/config';
import type { FlowStep } from '@/lib/types';

interface LandingViewProps {
  config: PublicConfigStatus;
}

const INITIAL_STEPS: FlowStep[] = [
  {
    id: 'landing-sso',
    title: 'Domain-routed sign-in with PKCE',
    state: 'pending',
    request: { method: 'GET', url: '/api/auth/login?login_hint=<email>' },
    note: 'Typing an @acme.test email sends the browser to Acme’s SAML IdP; @globex.test routes to Globex’s OIDC provider; @northwind-studio.test signs in with a password.',
    docsHref: 'https://docs.lumoauth.dev/user-guide/authentication/enterprise-sso',
  },
  {
    id: 'landing-org-claims',
    title: 'Issue customer-scoped JWT access token',
    state: 'pending',
    note: 'LumoAuth adds org_id, org_slug, org_name, and org_role claims for the active customer organization.',
    docsHref: 'https://docs.lumoauth.dev/user-guide/user-management/organizations',
  },
  {
    id: 'landing-signup',
    title: 'Or register a new company workspace',
    state: 'pending',
    request: { method: 'POST', url: '/api/signup' },
    note: 'Creates a new customer organization in LumoAuth, adds editor and viewer roles, and emails an invitation to the first administrator.',
    docsHref: 'https://docs.lumoauth.dev/tracks/b2b',
  },
];

export function LandingView({ config }: LandingViewProps) {
  const [workEmail, setWorkEmail] = React.useState('');
  const [companyName, setCompanyName] = React.useState('');
  const [adminEmail, setAdminEmail] = React.useState('');
  const [signingUp, setSigningUp] = React.useState(false);
  const [signupResult, setSignupResult] = React.useState<{
    organization: { slug: string; name: string };
    invitedEmail: string;
    role: string;
    portalUrl: string;
  } | null>(null);
  const [signupError, setSignupError] = React.useState<string | null>(null);
  const [steps, setSteps] = React.useState<FlowStep[]>(INITIAL_STEPS);

  function handleEmailSignIn(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = workEmail.trim();
    const target = trimmed
      ? `/api/auth/login?login_hint=${encodeURIComponent(trimmed)}`
      : '/api/auth/login';
    window.location.assign(target);
  }

  async function handleCompanySignup(event: React.FormEvent) {
    event.preventDefault();
    setSigningUp(true);
    setSignupError(null);
    setSignupResult(null);

    try {
      const response = await fetch('/api/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          companyName: companyName.trim(),
          adminEmail: adminEmail.trim(),
        }),
      });
      const data = await response.json();
      if (Array.isArray(data.steps)) {
        setSteps([...data.steps, INITIAL_STEPS[1]]);
      }
      if (!response.ok) {
        setSignupError(data.error_description || data.error || 'Could not create company workspace.');
      } else {
        setSignupResult(data);
        setCompanyName('');
        setAdminEmail('');
      }
    } catch (err) {
      setSignupError(err instanceof Error ? err.message : 'Network error.');
    } finally {
      setSigningUp(false);
    }
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">C</span>
          <div>
            <strong>Coretable</strong>
            <span className="brand-sub">B2B project workspaces</span>
          </div>
        </div>
        <div className="topbar-actions">
          <a href="/api/auth/login" className="btn btn-primary">
            Sign in
          </a>
        </div>
      </header>

      <main className="split-layout">
        <div className="main-col">
          <section className="card hero-card">
            <div className="eyebrow">Multi-customer B2B SaaS on LumoAuth</div>
            <h1>Projects for every business customer</h1>
            <p className="lead">
              Each customer gets its own isolated organization, roles, and self-service admin
              portal. Sign in with your work email—Acme routes to SAML, Globex routes to OpenID
              Connect, and studios sign in with a password.
            </p>

            <form className="inline-form" onSubmit={handleEmailSignIn}>
              <label htmlFor="work-email" className="sr-only">Work email</label>
              <input
                id="work-email"
                type="email"
                className="input"
                placeholder="Work email (e.g. maya.chen@northwind-studio.test or jordan.lee@acme.test)"
                value={workEmail}
                onChange={(e) => setWorkEmail(e.target.value)}
              />
              <button type="submit" className="btn btn-primary">
                Continue with email
              </button>
            </form>

            <div className="preset-grid">
              <div className="preset-card">
                <div className="preset-head">
                  <strong>Northwind Studio</strong>
                  <span className="pill">Password</span>
                </div>
                <p className="muted">Five-person studio. Maya belongs to both Northwind Studio (admin) and Acme (editor).</p>
                <a
                  href={`/api/auth/login?login_hint=${encodeURIComponent('maya.chen@northwind-studio.test')}&organization=northwind-studio`}
                  className="link-inline"
                >
                  Sign in as Maya Chen →
                </a>
              </div>

              <div className="preset-card">
                <div className="preset-head">
                  <strong>Acme</strong>
                  <span className="pill accent">SAML 2.0 + SCIM</span>
                </div>
                <p className="muted">Domain <code>acme.test</code> routes to the local SimpleSAMLphp IdP at <code>{config.samlIdpUrl}</code>.</p>
                <a
                  href={`/api/auth/login?login_hint=${encodeURIComponent('jordan.lee@acme.test')}&organization=acme`}
                  className="link-inline"
                >
                  Sign in as Acme user →
                </a>
              </div>

              <div className="preset-card">
                <div className="preset-head">
                  <strong>Globex</strong>
                  <span className="pill">OpenID Connect</span>
                </div>
                <p className="muted">Domain <code>globex.test</code> signs in through an enterprise OIDC provider configured in the Portal.</p>
                <a
                  href={`/api/auth/login?login_hint=${encodeURIComponent('diego.santos@globex.test')}&organization=globex`}
                  className="link-inline"
                >
                  Sign in as Diego Santos →
                </a>
              </div>
            </div>
          </section>

          <section className="card">
            <h2>Start a new company workspace</h2>
            <p className="muted">
              Calls <code>POST /api/signup</code> on the Express API, which creates a customer
              organization in LumoAuth, adds <code>editor</code> and <code>viewer</code> roles, and
              emails an administrator invitation.
            </p>

            <form className="signup-form" onSubmit={handleCompanySignup}>
              <div className="field">
                <label htmlFor="company-name">Company name</label>
                <input
                  id="company-name"
                  type="text"
                  required
                  className="input"
                  placeholder="Contoso Builders"
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="admin-email">First administrator email</label>
                <input
                  id="admin-email"
                  type="email"
                  required
                  className="input"
                  placeholder="alex.morgan@contoso.test"
                  value={adminEmail}
                  onChange={(e) => setAdminEmail(e.target.value)}
                />
              </div>
              <button type="submit" className="btn btn-secondary" disabled={signingUp}>
                {signingUp ? 'Creating organization…' : 'Create organization and invite admin'}
              </button>
            </form>

            {signupError && <p className="alert alert-error">{signupError}</p>}

            {signupResult && (
              <div className="alert alert-ok">
                <strong>Created customer organization &ldquo;{signupResult.organization.name}&rdquo;</strong>{' '}
                (<code>{signupResult.organization.slug}</code>) and invited{' '}
                <code>{signupResult.invitedEmail}</code> as <code>{signupResult.role}</code>.
                <div style={{ marginTop: '0.5rem' }}>
                  <a href={signupResult.portalUrl} target="_blank" rel="noreferrer" className="link-inline">
                    Open Customer Admin Portal →
                  </a>
                </div>
              </div>
            )}
          </section>
        </div>

        <div className="side-col">
          <HowThisWorks steps={steps} />
        </div>
      </main>
    </div>
  );
}
