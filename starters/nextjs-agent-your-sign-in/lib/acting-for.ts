import 'server-only';
// The error class comes from @lumoauth/agent, the package that throws it. next.config.js keeps that
// package outside the bundle, so the class of @lumoauth/nextjs/server is another copy here, and
// `instanceof` with that copy is false.
import { LumoAuthApiError } from '@lumoauth/agent';
import { agentTokenForUser } from '@lumoauth/nextjs/server';
import { agent } from './lumoauth';
import { userToken } from './user';

/** What the agent asks for when it acts for a user. The registration and the agent must both allow it. */
export const USER_SCOPE = 'invoices:read';

/** The facts of the agent's token for a user, as the page shows them. Never the token itself. */
export interface TokenFacts {
  /** LumoAuth's ID of the user. */
  sub: string;
  /** The agent that acts: its ID in LumoAuth, and its name. */
  act: { sub: string; name?: string };
  /** The user at your identity provider: the issuer and the `sub` of its token. */
  subject_origin: { iss: string; sub: string };
  scope: string;
  aud: string;
  iss: string;
  /** Seconds since 1970. */
  exp: number;
}

/** The agent's token for the signed-in user, with the facts that it carries. */
export interface ActingFor {
  token: string;
  facts: TokenFacts;
}

/** LumoAuth refused the token for the user. `reason` is the sentence that LumoAuth sent. */
export class ExchangeRefused extends Error {
  constructor(
    readonly code: string,
    readonly reason: string,
    readonly help: string | null,
  ) {
    super(reason);
  }
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/**
 * The agent's token for the user who is signed in with your identity provider.
 *
 * `agentTokenForUser()` sends the user's JWT to the token endpoint of your
 * organization (an RFC 8693 token exchange). The agent proves who it is with
 * its own key. LumoAuth checks the JWT against the registration under "Users
 * from your identity provider" and answers with a token that names the user
 * (`sub`), the agent (`act`) and the user at your identity provider
 * (`subject_origin`).
 *
 * @returns null when nobody is signed in.
 * @throws ExchangeRefused when LumoAuth refuses, for example because the
 *   identity provider is not registered or the agent is not on its list.
 */
export async function agentTokenForSignedInUser(): Promise<ActingFor | null> {
  let token: string | null;
  try {
    token = await agentTokenForUser(userToken, { agent, scope: USER_SCOPE });
  } catch (error) {
    if (error instanceof LumoAuthApiError) {
      const body = (error.body ?? {}) as { error?: unknown; error_description?: unknown; error_uri?: unknown };
      const help = text(body.error_uri);
      throw new ExchangeRefused(text(body.error) || error.code, text(body.error_description) || error.message, help.startsWith('https://') ? help : null);
    }
    throw error;
  }
  if (!token) return null;

  // The agent received this token from the token endpoint of LumoAuth over TLS,
  // so it reads the claims without a second check of the signature. An API
  // that RECEIVES such a token from an agent must verify it: see the recipe
  // "An agent reads only the documents of its user".
  const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')) as Record<string, unknown>;
  const act = (claims.act ?? {}) as Record<string, unknown>;
  const origin = (claims.subject_origin ?? {}) as Record<string, unknown>;
  return {
    token,
    facts: {
      sub: text(claims.sub),
      act: { sub: text(act.sub), ...(typeof act.name === 'string' ? { name: act.name } : {}) },
      subject_origin: { iss: text(origin.iss), sub: text(origin.sub) },
      scope: text(claims.scope),
      aud: Array.isArray(claims.aud) ? claims.aud.join(' ') : text(claims.aud),
      iss: text(claims.iss),
      exp: typeof claims.exp === 'number' ? claims.exp : 0,
    },
  };
}
