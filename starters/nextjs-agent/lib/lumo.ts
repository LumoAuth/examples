import { NextResponse } from 'next/server';
import { LumoAuth, LumoAuthApiError } from '@lumoauth/client';

// Server-side LumoAuth client, authenticated as the agent. The agent's access
// token carries its identity; LumoAuth enforces what it may do via the
// capabilities and policies that you set in the portal.
//
// `baseUrl` is the ROOT domain (no /orgs/...). `orgId` is the organization of
// the agent.
const baseUrl = process.env.NEXT_PUBLIC_LUMOAUTH_DOMAIN;
const orgId = process.env.NEXT_PUBLIC_LUMOAUTH_ORG_ID;
const token = process.env.LUMOAUTH_AGENT_TOKEN ?? '';

if (!baseUrl) throw new Error('NEXT_PUBLIC_LUMOAUTH_DOMAIN must be set');
if (!orgId) throw new Error('NEXT_PUBLIC_LUMOAUTH_ORG_ID must be set');

export const lumo = new LumoAuth({ baseUrl, orgId, token: () => token });

/**
 * The answer of a route when LumoAuth refuses the agent's own call: the agent
 * token has expired, or the agent may not act on behalf of users
 * (`delegation_not_permitted`).
 */
export function lumoError(err: unknown) {
  if (!(err instanceof LumoAuthApiError)) throw err;
  return NextResponse.json(
    { error: 'agent_call_refused', status: err.statusCode, reason: err.message },
    { status: 502 },
  );
}
