// Creates what the recipe needs: an agent that may act for users, a user who
// owns it, and the person whom the agent asks. Run it again at any time.
//
//   node approvals/async-authorization/setup.mjs
//
// The API key needs the scopes admin:agents:read, admin:agents:write and
// admin:users:write.
import { randomBytes } from 'node:crypto';
import { call, ensure, printEnv } from '../../_lib/admin.mjs';

const agent = await ensure('/admin/agents', (a) => a.name === 'Report agent', {
  name: 'Report agent',
  description: 'Builds the quarterly report at night, and sends it for a person.',
  identityType: 'client_secret',
  capabilities: ['email_access:send'],
  // The switch "May act on behalf of users" of the portal.
  canActOnBehalfOfUsers: true,
});

// LumoAuth shows a secret once, in the answer that creates it. On a second
// run the script therefore asks for a new secret, and the old one stops.
const secret =
  agent.clientSecret ??
  (await call('POST', `/admin/agents/${agent.agentId}/rotate-credentials`)).data.clientSecret;

const user = (email, name) =>
  ensure('/admin/users', (u) => u.email === email, {
    email,
    name,
    // The recipe never signs in as these users, so nobody needs the password.
    password: `${randomBytes(18).toString('base64url')}#Aa1`,
    emailVerified: true,
  });

// The owner of an agent cannot decide its requests, and the agent belongs to
// the person who created it: you. Give it to another person, so that you can
// decide in the portal.
const owner = await user('maya.chen@example.com', 'Maya Chen');
await call('PATCH', `/admin/agents/${agent.agentId}`, { ownerId: owner.id });

// The person for whom the agent wants to send the report.
const person = await user('sam.rivera@example.com', 'Sam Rivera');

console.log(`Agent "${agent.name}" is ready. It asks ${person.email}.`);
printEnv({ AGENT_CLIENT_ID: agent.agentId, AGENT_CLIENT_SECRET: secret, USER_EMAIL: person.email });
