import { LumoAuth } from '@lumoauth/client';

// Server-side LumoAuth client, authenticated as the agent. The agent's access
// token carries its identity; the LumoAuth PDP enforces what the agent may do
// through the policies configured in the portal.
//
// `baseUrl` is the root host (no /orgs/...). Organization-scoped calls (such
// as push approvals) use `orgId`; permission checks resolve the organization
// from the agent token.
let client: LumoAuth | null = null;

export function getLumo(): LumoAuth {
  if (client) return client;

  const baseUrl = process.env.NEXT_PUBLIC_LUMOAUTH_DOMAIN;
  const orgId = process.env.NEXT_PUBLIC_LUMOAUTH_ORG_ID;

  if (!baseUrl) throw new Error('NEXT_PUBLIC_LUMOAUTH_DOMAIN must be set');
  if (!orgId) throw new Error('NEXT_PUBLIC_LUMOAUTH_ORG_ID must be set');

  client = new LumoAuth({
    baseUrl,
    orgId,
    token: () => process.env.LUMOAUTH_AGENT_TOKEN ?? '',
  });
  return client;
}
