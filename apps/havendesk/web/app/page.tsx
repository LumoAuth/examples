import { auth, currentUser } from '@lumoauth/nextjs/server';
import { ShieldCheck, Sparkles } from 'lucide-react';
import { ConfigGuard } from '@/components/config-guard';
import { HavendeskShell } from '@/components/havendesk-shell';
import type { FlowStep } from '@/components/how-this-works';
import { decodeClaims } from '@/lib/claims';
import { getConfigStatus } from '@/lib/config';
import { hasPermission } from '@/lib/staff';
import { INITIAL_TICKETS } from '@/lib/tickets';

export const dynamic = 'force-dynamic';

/** What to say when LumoAuth refused the sign-in. Other codes are shown as they are. */
const SIGN_IN_ERRORS: Record<string, string> = {
  access_denied: 'You did not allow Havendesk to use your account, so you are not signed in.',
  invalid_scope: 'LumoAuth does not know a scope that Havendesk asks for. Run the seed again.',
  invalid_target: 'LumoAuth refused the scopes of the MCP servers. Run the seed again.',
};

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ signin_error?: string }>;
}) {
  const status = getConfigStatus();
  if (!status.ready) {
    return <ConfigGuard status={status} />;
  }

  const session = await auth();
  const token = session.getToken();
  if (!session.isSignedIn || !session.userId || !token) {
    const { signin_error: signInError } = await searchParams;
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
          {signInError && (
            <p className="hd-text-danger" role="alert">
              {SIGN_IN_ERRORS[signInError] ?? `LumoAuth refused the sign-in (${signInError.slice(0, 40)}).`}
            </p>
          )}
          <p className="hd-signin-copy">
            Sign in with your work account to open the support queue and let Haven work on tickets for you.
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
  const [canApprove, canLead] = await Promise.all([
    hasPermission(token, 'jit.approve'),
    hasPermission(token, 'audit.view'),
  ]);

  const initialSteps: FlowStep[] = [
    {
      id: 'rep-session',
      title: 'You signed in (authorization code with PKCE)',
      state: 'done',
      request: { method: 'GET', url: '/api/auth/callback' },
      note:
        'The server exchanged the code and keeps your tokens in an encrypted httpOnly cookie. This page gets the claims only.',
      claims: decodeClaims(token),
      docsHref: 'https://docs.lumoauth.dev/quickstarts/nextjs',
    },
  ];

  return (
    <HavendeskShell
      profile={{
        userId: session.userId,
        email: String(user?.email ?? session.userId),
        name: String(user?.name ?? user?.email ?? session.userId),
        canApprove,
        canLead,
      }}
      initialTickets={INITIAL_TICKETS}
      orgId={status.orgId}
      portalUrl={`${status.baseUrl}/orgs/${status.orgId}/portal`}
      initialSteps={initialSteps}
    />
  );
}
