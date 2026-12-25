/** Concierge's own LumoAuth identity, and the tokens with which it acts for a person. */
import { randomUUID } from 'node:crypto';
import { LumoAgent, decodeJwt } from '@lumoauth/agent';
import { DOCS, claimsOf, statusOf, type FlowTracer } from './tracer.js';

export const LUMOAUTH_URL = (process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
const ORG_ID = process.env.LUMOAUTH_ORG_ID || '';

/** The address that LumoAuth knows for the travel tools. It is the audience of the token. */
const TRAVEL_RESOURCE = process.env.TRAVEL_MCP_RESOURCE || process.env.TRAVEL_MCP_URL || 'http://localhost:4102/mcp';

export const apiPath = (path: string) => `/orgs/${ORG_ID}/api/v1${path}`;

export const lumo = new LumoAgent({
  baseUrl: LUMOAUTH_URL,
  orgId: ORG_ID,
  clientId: process.env.LUMOAUTH_AGENT_CLIENT_ID,
  clientSecret: process.env.LUMOAUTH_AGENT_CLIENT_SECRET,
});

export interface Delegation {
  /** Opens the travel tools for one person. Keep it on the server. */
  token: string;
  /** `sub` of the token: the person. */
  userId: string;
}

/** The person took the access back, or the sign-in ended. */
export class DelegationRefused extends Error {}

/**
 * Exchanges the access token of the signed-in person for a token in which `sub` is the
 * person and `act.sub` is Concierge (RFC 8693). Only the travel tools accept it.
 */
export async function actFor(userAccessToken: string, tracer: FlowTracer): Promise<Delegation> {
  const request = { method: 'POST', url: apiPath('/oauth/token') };
  const key = randomUUID();
  lumo.delegation.setUserToken(key, userAccessToken);
  try {
    const token = await lumo.delegation.exchange(
      key,
      ['calendar:read', 'calendar:write', 'travel:search', 'travel:book'],
      { resource: TRAVEL_RESOURCE },
    );
    tracer.record({
      title: 'LumoAuth gave Concierge a token to act for you',
      state: 'done',
      request,
      status: 200,
      claims: claimsOf(token),
      docsHref: DOCS.delegation,
    });
    return { token, userId: String(decodeJwt(token).claims.sub) };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'LumoAuth refused the token exchange.';
    tracer.record({
      title: 'LumoAuth gave Concierge no token to act for you',
      state: 'failed',
      request,
      status: statusOf(error),
      error: message,
      docsHref: DOCS.delegation,
    });
    throw statusOf(error) === 429 ? error : new DelegationRefused(message);
  } finally {
    // The SDK keeps the tokens of a session in memory. This one ends here.
    await lumo.delegation.revoke(key);
  }
}
