// Creates what the recipe needs: two scopes for a calendar, the application
// through which a person signs in and allows them, and an agent that may act
// for people. Run it again at any time.
//
//   node delegation/act-for-a-user/setup.mjs
//
// The API key needs the scopes admin:permissions:read, admin:permissions:write,
// admin:clients:read, admin:clients:write, admin:agents:read and
// admin:agents:write.
import { call, ensure, printEnv } from '../../_lib/admin.mjs';

for (const [name, description] of [
  ['calendar:read', 'Read the events of your calendar.'],
  ['calendar:write', 'Add and change events in your calendar.'],
]) {
  await ensure('/admin/scopes', (s) => s.name === name, { name, description });
}

// The person signs in here and allows both scopes. An agent can never get
// more than the person allowed.
const redirectUris = [`http://localhost:${process.env.PORT ?? 3000}/auth/callback`];
const scopes = ['openid', 'profile', 'email', 'offline_access', 'calendar:read', 'calendar:write'];
const app = await ensure('/admin/clients', (c) => c.name === 'Acme Calendar', {
  name: 'Acme Calendar',
  redirectUris,
  isConfidential: false,
  scopes,
});
// A second run with another port replaces the redirect address.
await call('PATCH', `/admin/clients/${app.clientId}`, { redirectUris, scopes });

const agent = await ensure('/admin/agents', (a) => a.name === 'Calendar assistant', {
  name: 'Calendar assistant',
  description: 'Reads the calendar of a person and suggests times for meetings.',
  identityType: 'client_secret',
  // The agent may only read, whatever the person allowed.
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
