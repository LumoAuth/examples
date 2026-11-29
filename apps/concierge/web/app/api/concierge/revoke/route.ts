/**
 * Revokes the signed-in person's current OAuth access token at LumoAuth so the
 * next delegated token exchange from Concierge is immediately refused.
 *
 * For revoking Concierge across every linked Token Vault account and pending
 * approval at once, the UI also opens LumoAuth's hosted `/account/my-agents` page.
 */
import { NextResponse } from 'next/server';
import { auth } from '@lumoauth/nextjs/server';
import { accountUrls, lumoApiBase, lumoOrgId } from '@/lib/lumo';

export async function POST() {
  const session = await auth();
  if (!session.isSignedIn) {
    return NextResponse.json({ ok: false, error: 'Sign in first.' }, { status: 401 });
  }

  const token = session.getToken();
  const clientId = process.env.NEXT_PUBLIC_LUMOAUTH_CLIENT_ID || '';
  const clientSecret = process.env.LUMOAUTH_CLIENT_SECRET || '';
  if (!token || !clientId) {
    return NextResponse.json({ ok: false, error: 'No active user token to revoke.' }, { status: 400 });
  }

  const form = new URLSearchParams({
    token,
    token_type_hint: 'access_token',
    client_id: clientId,
    ...(clientSecret ? { client_secret: clientSecret } : {}),
  });

  const revokeUrl = `${lumoApiBase()}/oauth/revoke`;
  const response = await fetch(revokeUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form,
  });

  const step = {
    id: `revoke-${Date.now()}`,
    title: 'Revoked user delegation token at LumoAuth (RFC 7009)',
    state: response.ok ? ('done' as const) : ('failed' as const),
    request: { method: 'POST', url: `/orgs/${lumoOrgId() || '<org>'}/api/v1/oauth/revoke` },
    status: response.status,
    note: response.ok
      ? 'LumoAuth invalidated the access token. Concierge\'s next RFC 8693 token exchange will be refused.'
      : 'LumoAuth refused the revocation request.',
    docsHref: 'https://docs.lumoauth.dev/agents/delegation',
  };

  return NextResponse.json(
    {
      ok: response.ok,
      message: response.ok
        ? 'Delegation token revoked. Ask Concierge a question now to see LumoAuth refuse it.'
        : `Revocation answered HTTP ${response.status}.`,
      myAgentsUrl: accountUrls().myAgents,
      steps: [step],
    },
    { status: response.ok ? 200 : response.status },
  );
}
