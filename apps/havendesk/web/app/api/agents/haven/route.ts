// Reads the status of Haven, and lets a support lead suspend or resume it. LumoAuth
// checks the lead's permission first, because the call itself uses the API key.
import { NextResponse } from 'next/server';
import { lumoAdminFetch } from '@/lib/lumo';
import { hasPermission, requireStaff } from '@/lib/staff';

export async function GET(request: Request) {
  const staff = await requireStaff(request, 'agents.view', 'Only a support lead can see the status of Haven.');
  if (staff instanceof NextResponse) return staff;

  const agentId = process.env.AGENT_CLIENT_ID;
  if (!agentId) {
    return NextResponse.json({ error: 'AGENT_CLIENT_ID is not configured.' }, { status: 500 });
  }

  const [agentRes, canManage] = await Promise.all([
    lumoAdminFetch<{ data?: Record<string, unknown> }>(`/admin/agents/${encodeURIComponent(agentId)}`),
    hasPermission(staff.token, 'agents.edit'),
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
  const staff = await requireStaff(request, 'agents.edit', 'Only a support lead can suspend or resume Haven.');
  if (staff instanceof NextResponse) return staff;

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
      ...(result.ok
        ? { status: body.action === 'suspend' ? 'suspended' : 'active' }
        : { error: 'LumoAuth refused the change.' }),
    },
    { status: result.status },
  );
}
