// Registers the agent of this recipe, "Room booking agent", which may read
// bookings, and gives it to another person, so that you can approve its
// requests. Run it again at any time.
//
//   node frameworks/google-adk/setup.mjs
//
// The API key needs the scopes admin:agents:read, admin:agents:write and
// admin:users:write.
import { randomBytes } from 'node:crypto';
import { call, ensure, printEnv } from '../../_lib/admin.mjs';

const agent = await ensure('/admin/agents', (a) => a.name === 'Room booking agent', {
  name: 'Room booking agent',
  description: 'Reads room bookings. It asks a person before it changes one, and it may not cancel one.',
  identityType: 'client_secret',
  capabilities: ['bookings:read'],
});

// LumoAuth shows a secret once, in the answer that creates it. On a second
// run the script therefore asks for a new secret, and the old one stops.
const secret =
  agent.clientSecret ??
  (await call('POST', `/admin/agents/${agent.agentId}/rotate-credentials`)).data.clientSecret;

// The owner of an agent cannot decide its requests, and the agent belongs to
// the person who created it: you. Give it to another person, so that you can
// approve in the portal.
const owner = await ensure('/admin/users', (u) => u.email === 'maya.chen@example.com', {
  email: 'maya.chen@example.com',
  name: 'Maya Chen',
  // The recipe never signs in as this user, so nobody needs the password.
  password: `${randomBytes(18).toString('base64url')}#Aa1`,
  emailVerified: true,
});
await call('PATCH', `/admin/agents/${agent.agentId}`, { ownerId: owner.id });

console.log(`Agent "${agent.name}" holds bookings:read. Its owner is ${owner.email}.`);
printEnv({ AGENT_CLIENT_ID: agent.agentId, AGENT_CLIENT_SECRET: secret });
