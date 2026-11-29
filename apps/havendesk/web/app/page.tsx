import { auth, currentUser } from '@lumoauth/nextjs/server';
import { ShieldCheck, Sparkles } from 'lucide-react';
import { ConfigGuard } from '@/components/config-guard';
import { HavendeskShell } from '@/components/havendesk-shell';
import type { FlowStep } from '@/components/how-this-works';
import { getConfigStatus } from '@/lib/config';
import { INITIAL_TICKETS } from '@/lib/tickets';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const status = getConfigStatus();
  if (!status.ready) {
    return <ConfigGuard status={status} />;
  }

  const session = await auth();
  if (!session.isSignedIn) {
    return (
      <main className="hd-signin-wrap">
        <section className="hd-card hd-signin-card">
          <div className="hd-brand">
            <span className="hd-brand-mark" aria-hidden="true">H</span>
            <div>
              <h1>Havendesk</h1>
              <p className="hd-muted">Customer support desk with Haven AI copilot</p>
            </div>
          </div>
          <p className="hd-signin-copy">
            Sign in with your passkey or organization account to open the support queue,
            delegate tickets to Haven, and review high-value refund approvals.
          </p>
          <div className="hd-actions-row">
            <a href="/api/auth/login" className="hd-btn hd-btn-primary">
              <ShieldCheck size={16} aria-hidden="true" />
              Sign in with LumoAuth
            </a>
          </div>
          <p className="hd-muted hd-small">
            <Sparkles size={13} aria-hidden="true" /> Uses OAuth 2.0 Authorization Code with PKCE
            and an encrypted server-side session cookie.
          </p>
        </section>
      </main>
    );
  }

  const user = await currentUser();
  const token = session.getToken();
  const roles = Array.isArray(user?.roles) ? user.roles.map(String) : [];

  const initialSteps: FlowStep[] = [
    {
      id: 'rep-session',
      title: 'Representative signed in with Authorization Code + PKCE',
      state: 'done',
      request: { method: 'GET', url: '/api/auth/callback' },
      status: 200,
      note:
        'Next.js exchanged the authorization code on the server and sealed your tokens in an httpOnly cookie.',
      token: token ?? undefined,
      docsHref: 'https://docs.lumoauth.dev/user-guide/authentication/passkeys',
    },
  ];

  return (
    <HavendeskShell
      profile={{
        userId: session.userId ?? 'unknown',
        email: String(user?.email ?? session.userId ?? 'representative@northwind-labs.example'),
        name: String(user?.name ?? user?.email ?? 'Support Representative'),
        roles,
      }}
      initialTickets={INITIAL_TICKETS}
      orgId={status.orgId}
      portalUrl={`${status.baseUrl}/orgs/${status.orgId}/portal`}
      initialSteps={initialSteps}
    />
  );
}
