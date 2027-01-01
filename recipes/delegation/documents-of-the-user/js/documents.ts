// The rule of the tool `list_documents`: which documents a caller gets.
//
// LumoAuth does one part. It verifies who the user is and which agent acts,
// and it puts both into the access token. The tool does the other part: it
// decides which rows belong to that user. This file is that second part, and
// it reads nothing but the verified claims of the token.
//
//   cd delegation/documents-of-the-user/js && npm test

/** What the rule reads from a verified access token. `AccessTokenPrincipal` of @lumoauth/agent has this form. */
export interface Caller {
  /** The ID of the user in LumoAuth, or `agent_<agent id>` when the token names no user. */
  sub: string;
  /** `true` when the token is the agent's own token. */
  isAgent: boolean;
  /** The agent that acts for the user, or null. */
  act: { sub?: unknown } | null;
  /** For a user from your identity provider: the issuer and the user's ID there. */
  subjectOrigin: { iss: string; sub: string } | null;
  /** Every verified claim. A user of a LumoAuth customer organization has `org_id` here. */
  claims: Record<string, unknown>;
}

export interface Document {
  id: string;
  /** The customer organization that owns the document. Every row has one. */
  organization: string;
  title: string;
}

/** Sample rows of two customers. In your product this is a table with an organization column. */
export const DOCUMENTS: readonly Document[] = [
  { id: 'doc_1', organization: 'acme', title: 'Acme roadmap' },
  { id: 'doc_2', organization: 'acme', title: 'Acme price list' },
  { id: 'doc_3', organization: 'globex', title: 'Globex contract' },
];

/** Your own user table: the user ID of your identity provider, and the customer organization of that user. */
export const USERS: Readonly<Record<string, string>> = {
  user_ada: 'acme',
  user_ben: 'globex',
};

export type Decision =
  | { ok: true; user: string; organization: string; agent: string; documents: Document[] }
  | { ok: false; status: 403; error: 'user_required' | 'organization_unknown'; description: string };

const refuse = (error: 'user_required' | 'organization_unknown', description: string): Decision => ({ ok: false, status: 403, error, description });

/**
 * The organization of the user, from verified claims only.
 *
 * - A user from your identity provider: the token carries no organization,
 *   because LumoAuth knows only the issuer and the user's ID. The tool looks
 *   the user up in its own table. It compares the issuer first, because a
 *   second registered identity provider can issue the same user ID.
 * - A user who signed in with LumoAuth as a member of a customer
 *   organization: the token carries `org_id`.
 */
export function organizationOf(caller: Caller, usersIssuer: string): string | null {
  if (caller.subjectOrigin) {
    if (caller.subjectOrigin.iss !== usersIssuer) return null;
    return Object.hasOwn(USERS, caller.subjectOrigin.sub) ? USERS[caller.subjectOrigin.sub] : null;
  }
  const org = caller.claims.org_id;
  return typeof org === 'string' && org !== '' ? `lumoauth:${org}` : null;
}

/**
 * Decide one call of `list_documents`.
 *
 * The tool takes no user and no organization as an argument. A model writes
 * the arguments of a tool call, so an argument can name any customer. The
 * token cannot: LumoAuth signed it.
 */
export function listDocuments(caller: Caller, usersIssuer: string, documents: readonly Document[] = DOCUMENTS): Decision {
  // The agent's own token names no user. The tool has nobody to choose rows for.
  const agent = typeof caller.act?.sub === 'string' ? caller.act.sub : '';
  if (caller.isAgent || agent === '' || caller.sub === '' || caller.sub.startsWith('agent_')) {
    return refuse('user_required', 'This tool needs a token for a user, with the agent in "act".');
  }
  const organization = organizationOf(caller, usersIssuer);
  if (organization === null) {
    return refuse('organization_unknown', 'The user of this token belongs to no organization that this tool knows.');
  }
  return {
    ok: true,
    user: caller.subjectOrigin?.sub ?? caller.sub,
    organization,
    agent,
    // The one line that keeps customers apart: every query names the organization.
    documents: documents.filter((document) => document.organization === organization),
  };
}
