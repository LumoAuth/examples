// Creates what the recipe needs: the scope calendar:read, the application
// through which a person signs in and agrees to it, and an agent that may act
// for people. Run it again at any time.
//
//   node delegation/act-for-a-user/setup.mjs
//
// The API key needs the scopes admin:permissions:read, admin:permissions:write,
// admin:clients:read, admin:clients:write, admin:agents:read and
// admin:agents:write.
import { call, ensure, printEnv } from '../../_lib/admin.mjs';

await ensure('/admin/scopes', (s) => s.name === 'calendar:read', {
  name: 'calendar:read',
  description: 'Read the events of your calendar.',
});

// The person signs in here. The consent screen of this sign-in asks for
// calendar:read, and the agent can never get more than the person allowed.
const redirectUris = [`http://localhost:${process.env.PORT ?? 3000}/auth/callback`];
const app = await ensure('/admin/clients', (c) => c.name === 'Acme Calendar', {
  name: 'Acme Calendar',
  redirectUris,
  isConfidential: false,
  scopes: ['openid', 'profile', 'email', 'calendar:read'],
});

const agent = await ensure('/admin/agents', (a) => a.name === 'Calendar assistant', {
  name: 'Calendar assistant',
  description: 'Reads the calendar of a person and suggests times for meetings.',
  identityType: 'client_secret',
  capabilities: ['calendar:read'],
  // The switch "May act on behalf of users" of the portal.
  canActOnBehalfOfUsers: true,
});

// LumoAuth shows a secret once, in the answer that creates it. On a second
// run the script therefore asks for a new secret, and the old one stops.
const secret =
  agent.clientSecret ??
  (await call('POST', `/admin/agents/${agent.agentId}/rotate-credentials`)).data.clientSecret;

console.log(`The application "${app.name}" and the agent "${agent.name}" are ready.`);
printEnv({ LUMOAUTH_CLIENT_ID: app.clientId, AGENT_CLIENT_ID: agent.agentId, AGENT_CLIENT_SECRET: secret });
