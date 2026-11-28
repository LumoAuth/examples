// Registers the two members of the crew as two agents, each with its own
// capabilities: "Order researcher" may read orders, and "Refund clerk" may
// read orders too. Neither may refund by itself. Run it again at any time.
//
//   node frameworks/crewai/setup.mjs
//
// The API key needs the scopes admin:agents:read, admin:agents:write and
// admin:users:write.
import { randomBytes } from 'node:crypto';
import { call, ensure, printEnv } from '../../_lib/admin.mjs';

// The owner of an agent cannot decide its requests, and an agent belongs to
// the person who created it: you. The agents go to another person, so that
// you can approve in the portal.
const owner = await ensure('/admin/users', (u) => u.email === 'maya.chen@example.com', {
  email: 'maya.chen@example.com',
  name: 'Maya Chen',
  // The recipe never signs in as this user, so nobody needs the password.
  password: `${randomBytes(18).toString('base64url')}#Aa1`,
  emailVerified: true,
});

async function member(name, description, capabilities) {
  const agent = await ensure('/admin/agents', (a) => a.name === name, {
    name,
    description,
    identityType: 'client_secret',
    capabilities,
  });
  await call('PUT', `/admin/agents/${agent.agentId}/scopes`, { scopes: capabilities });
  await call('PATCH', `/admin/agents/${agent.agentId}`, { ownerId: owner.id });
  // LumoAuth shows a secret once. A second run therefore makes a new secret.
  const secret =
    agent.clientSecret ??
    (await call('POST', `/admin/agents/${agent.agentId}/rotate-credentials`)).data.clientSecret;
  console.log(`Agent "${name}" holds: ${capabilities.join(', ')}`);
  return { id: agent.agentId, secret };
}

const researcher = await member('Order researcher', 'Looks up orders for the support crew.', ['orders:read']);
const clerk = await member('Refund clerk', 'Prepares refunds. A person approves each one.', ['orders:read']);

printEnv({
  RESEARCHER_CLIENT_ID: researcher.id,
  RESEARCHER_CLIENT_SECRET: researcher.secret,
  CLERK_CLIENT_ID: clerk.id,
  CLERK_CLIENT_SECRET: clerk.secret,
});
