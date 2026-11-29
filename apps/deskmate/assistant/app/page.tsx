import { auth, currentUser } from '@lumoauth/nextjs/server';
import type { FlowStep } from '@/app/api/ask/route';
import { ChatWorkspace } from '@/components/ChatWorkspace';
import { ConfigCheck } from '@/components/ConfigCheck';
import { HowThisWorks } from '@/components/HowThisWorks';
import { getPublicConfigStatus, getServerConfig, nextAuthOverrides } from '@/lib/config';
import { decodeJwt } from '@/lib/jwt';
import { readServerSession } from '@/lib/session';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const publicConfig = getPublicConfigStatus();
  const serverConfig = getServerConfig();

  if (!publicConfig.ready || !serverConfig) {
    return <ConfigCheck config={publicConfig} />;
  }

  const overrides = nextAuthOverrides(serverConfig);
  const { isSignedIn } = await auth(overrides);

  const idleSteps: FlowStep[] = [
    {
      id: 'sign-in',
      title: 'Employee signs in at Organization A (IdP)',
      state: 'pending',
      request: { method: 'GET', url: '/api/auth/login' },
      note: 'Organization A authenticates the employee and returns an OpenID Connect ID token.',
      docsHref: 'https://docs.lumoauth.dev/quickstarts/nextjs',
    },
    {
      id: 'id-jag-exchange',
      title: 'Deskmate asks Organization A for an identity assertion (ID-JAG)',
      state: 'pending',
      request: { method: 'POST', url: `${serverConfig.idpIssuer}/oauth/token` },
      note: 'RFC 8693 token exchange swaps the ID token for a single-use ID-JAG targeting Organization B.',
      docsHref: 'https://docs.lumoauth.dev/agents/cross-app-access#idp-role--issuing-id-jags',
    },
    {
      id: 'jwt-bearer-redeem',
      title: 'Deskmate redeems the ID-JAG at Organization B (no consent screen)',
      state: 'pending',
      request: { method: 'POST', url: `${serverConfig.wikiIssuer}/oauth/token` },
      note: 'RFC 7523 jwt-bearer verifies Organization A keys and matches the employee by verified email.',
      docsHref: 'https://docs.lumoauth.dev/agents/cross-app-access#resource-as-role--accepting-id-jags',
    },
    {
      id: 'wiki-api-call',
      title: 'Deskmate reads matching articles from the Wiki API',
      state: 'pending',
      request: { method: 'GET', url: `${serverConfig.wikiResourceUri}/articles` },
      note: 'FastAPI verifies the Organization B access token locally and returns policy articles.',
      docsHref: 'https://docs.lumoauth.dev/quickstarts/python',
    },
  ];

  if (!isSignedIn) {
    return (
      <main className="page-shell">
        <div className="workspace-grid">
          <section className="card signin-card">
            <div className="eyebrow">Northwind Labs · Cross App Access</div>
            <h1>Deskmate Assistant</h1>
            <p className="lead">
              Sign in as an employee of Organization A (<code>{publicConfig.idpOrgId}</code>) to ask
              questions about internal policies stored in the Organization B Wiki (
              <code>{publicConfig.wikiOrgId}</code>).
            </p>
            <p className="muted">
              Organization A has a policy allowing Deskmate to read the wiki on an employee&apos;s
              behalf, and Organization B trusts Organization A. When you ask a question, Deskmate
              completes both token exchanges on the server with no consent screen.
            </p>
            <div className="signin-actions">
              <a href="/api/auth/login" className="btn btn-primary">
                Sign in with Organization A
              </a>
              <a
                href={publicConfig.idpDelegationUrl}
                target="_blank"
                rel="noreferrer"
                className="link-inline"
              >
                Org A Cross-app access ↗
              </a>
              <a
                href={publicConfig.wikiDelegationUrl}
                target="_blank"
                rel="noreferrer"
                className="link-inline"
              >
                Org B Cross-app access ↗
              </a>
            </div>
          </section>

          <HowThisWorks steps={idleSteps} />
        </div>
      </main>
    );
  }

  const user = await currentUser(overrides);
  const serverSession = await readServerSession(serverConfig.sessionSecret);
  const decodedIdToken = decodeJwt(serverSession?.idToken);

  const signedInSteps: FlowStep[] = [
    {
      id: 'sign-in',
      title: 'Employee signed in at Organization A (IdP)',
      state: 'done',
      request: { method: 'GET', url: '/api/auth/callback' },
      status: 200,
      note: 'Organization A issued an OIDC ID token. Deskmate keeps it inside an encrypted httpOnly cookie.',
      decodedToken: decodedIdToken,
      tokenTitle: 'Organization A ID token',
      tokenVerified: true,
      docsHref: 'https://docs.lumoauth.dev/quickstarts/nextjs',
    },
    ...idleSteps.slice(1),
  ];

  return (
    <ChatWorkspace
      employeeName={user?.name || user?.email || 'Employee'}
      employeeEmail={user?.email || String(decodedIdToken?.payload?.email ?? '')}
      config={publicConfig}
      initialSteps={signedInSteps}
    />
  );
}
