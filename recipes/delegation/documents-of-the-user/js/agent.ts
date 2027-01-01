// The agent. For each user it exchanges the user's token of your identity
// provider for a LumoAuth token, and calls `list_documents` with that token.
// LumoAuth Guard decides about the call first, from the capabilities of the
// agent. The last call uses the agent's own token, which names no user.
//
//   cd delegation/documents-of-the-user/js && npm run agent
import { LumoAgent } from '@lumoauth/agent';
import { Guard, GuardError } from '@lumoauth/agent/guard';
import { userToken } from './user-token.ts';

const api = process.env.DOCUMENTS_API_URL ?? `http://localhost:${process.env.PORT ?? 4010}`;

// Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
const agent = new LumoAgent();
const guard = new Guard({ agent, labels: { list_documents: { capability: 'documents:read', risk: 'read' } } });
// The label says which capability the tool needs. The Guard allows the call when the agent holds it.
const tool = guard.describeTool({ name: 'list_documents', description: 'Lists the documents of the organization of the user.' });

async function listDocuments(token: string): Promise<string> {
  // The Guard's part: may this agent call the tool at all?
  const ticket = await guard.check(tool, {});
  const response = await fetch(`${api}/tools/list_documents`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
  guard.finish(ticket, { outcome: response.ok ? 'succeeded' : 'failed' });
  const body = (await response.json()) as { organization?: string; documents?: { title: string }[]; error?: string };
  if (!response.ok) return `refused: ${response.status} ${body.error}`;
  const titles = (body.documents ?? []).map((document) => document.title);
  return `${body.organization}: ${titles.length > 0 ? titles.join(', ') : 'no documents'}`;
}

try {
  for (const user of ['user_ada', 'user_ben', 'user_eve']) {
    try {
      // The token names the user in `sub` and `subject_origin`, and this agent in `act`.
      const token = await agent.tokenForUser({ subjectToken: userToken(user), scope: 'documents:read', resource: api });
      console.log(`${user} -> ${await listDocuments(token)}`);
    } catch (error) {
      if (error instanceof GuardError) console.log(`${user} -> blocked by the Guard: ${error.message}`);
      else throw error;
    }
  }
  // The agent's own token. It names no user, and LumoAuth did not issue it for this API.
  const own = await agent.getAccessToken();
  console.log(`no user -> ${await listDocuments(own)}`);
} finally {
  await guard.close();
}
