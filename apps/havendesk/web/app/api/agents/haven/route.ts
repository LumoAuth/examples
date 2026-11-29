// Reads Haven's status and exposes the support-lead kill switch (`disable` /
// `enable`). Checks the signed-in user's `agents.edit` permission via LumoAuth
// RBAC before suspending or resuming Haven.
import { NextResponse } from 'next/server';
import { auth } from '@lumoauth/nextjs/server';
import { lumoAdminFetch, lumoBaseUrl } from '@/lib/lumo';

async function canManageAgent(accessToken: string): Promise<boolean> {
  const response = await fetch(`${lumoBaseUrl()}/api/v1/authz/check`, {
    method: 'POST',
    cache: 'no-store',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ permission: 'agents.edit' }),
  });
  if (!response.ok) return false;
  const body = (await response.json().catch(() => ({}))) as { allowed?: boolean; data?: { allowed?: boolean } };
  return Boolean(body.allowed ?? body.data?.allowed);
}

export async function GET() {
  const session = await auth();
  const token = session.getToken();
  if (!session.isSignedIn || !token) {
    return NextResponse.json({ error: 'Sign in first to inspect Haven.' }, { status: 401 });
  }

  const agentId = process.env.AGENT_CLIENT_ID;
  if (!agentId) {
    return NextResponse.json({ error: 'AGENT_CLIENT_ID is not configured.' }, { status: 500 });
  }

  const [agentRes, canManage] = await Promise.all([
    lumoAdminFetch<{ data?: Record<string, unknown> }>(`/admin/agents/${encodeURIComponent(agentId)}`),
    canManageAgent(token),
  ]);

  if (!agentRes.ok) {
    return NextResponse.json(agentRes.data, { status: agentRes.status });
  }

  const raw = agentRes.data?.data ?? {};
  return NextResponse.json({
    agent: {
      id: String(raw.agentId ?? agentId),
      name: String(raw.name ?? 'Haven'),
      status: String(raw.status ?? 'active'),
      capabilities: Array.isArray(raw.capabilities) ? raw.capabilities : [],
      canActOnBehalfOfUsers: Boolean(raw.canActOnBehalfOfUsers),
      suspendedAt: typeof raw.suspendedAt === 'string' ? raw.suspendedAt : null,
      suspendedBy: typeof raw.suspendedBy === 'string' ? raw.suspendedBy : null,
    },
    canManage,
  });
}

export async function POST(request: Request) {
  const session = await auth();
  const token = session.getToken();
  if (!session.isSignedIn || !token) {
    return NextResponse.json({ error: 'Sign in first.' }, { status: 401 });
  }

  const allowed = await canManageAgent(token);
  if (!allowed) {
    return NextResponse.json(
      { error: 'Only a support lead with the agents.edit permission can suspend or resume Haven.' },
      { status: 403 },
    );
  }

  const agentId = process.env.AGENT_CLIENT_ID;
  if (!agentId) {
    return NextResponse.json({ error: 'AGENT_CLIENT_ID is not configured.' }, { status: 500 });
  }

  const body = (await request.json().catch(() => ({}))) as { action?: 'suspend' | 'resume' };
  if (body.action !== 'suspend' && body.action !== 'resume') {
    return NextResponse.json({ error: 'action must be suspend or resume.' }, { status: 400 });
  }

  const verb = body.action === 'suspend' ? 'disable' : 'enable';
  const result = await lumoAdminFetch<Record<string, unknown>>(
    `/admin/agents/${encodeURIComponent(agentId)}/${verb}`,
    { method: 'POST' },
  );
  return NextResponse.json(
    {
      action: body.action,
      status: body.action === 'suspend' ? 'suspended' : 'active',
      lumo: result.data,
    },
    { status: result.status },
  );
}
