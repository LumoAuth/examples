// Creates what the recipe needs: an agent that may read and write invoices,
// and a user who owns it. Run it again at any time.
//
//   node approvals/auto-approve-rules/setup.mjs
//
// The API key needs the scopes admin:agents:read, admin:agents:write and
// admin:users:write.
import { randomBytes } from 'node:crypto';
import { call, ensure, printEnv } from '../../_lib/admin.mjs';

const agent = await ensure('/admin/agents', (a) => a.name === 'Bookkeeping agent', {
  name: 'Bookkeeping agent',
  description: 'Reads invoices and corrects them.',
  identityType: 'client_secret',
  // A rule approves only what is inside the capabilities of the agent.
  capabilities: ['invoices:read', 'invoices:write'],
});

// LumoAuth shows a secret once, in the answer that creates it. On a second
// run the script therefore asks for a new secret, and the old one stops.
const secret =
  agent.clientSecret ??
  (await call('POST', `/admin/agents/${agent.agentId}/rotate-credentials`)).data.clientSecret;

// The owner of an agent cannot write a rule for it, and the agent belongs to
// the person who created it: you. Give it to another person, so that you can
// write the rule in the portal.
const owner = await ensure('/admin/users', (u) => u.email === 'maya.chen@example.com', {
  email: 'maya.chen@example.com',
  name: 'Maya Chen',
  // The recipe never signs in as this user, so nobody needs the password.
  password: `${randomBytes(18).toString('base64url')}#Aa1`,
  emailVerified: true,
});
await call('PATCH', `/admin/agents/${agent.agentId}`, { ownerId: owner.id });

console.log(`Agent "${agent.name}" is ready. Its owner is ${owner.email}.`);
printEnv({ LUMOAUTH_AGENT_CLIENT_ID: agent.agentId, LUMOAUTH_AGENT_CLIENT_SECRET: secret });
