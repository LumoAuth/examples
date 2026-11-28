// Creates what the inbox needs: the application through which approvers sign
// in, and a role that lets a person decide the requests of agents. Run it
// again at any time.
//
//   node approvals/inbox-in-your-app/setup.mjs
//   APPROVER_EMAIL=riley.park@example.com node approvals/inbox-in-your-app/setup.mjs
//
// The API key needs the scopes admin:clients:read, admin:clients:write,
// admin:roles:read, admin:roles:write and admin:users:read.
import { call, ensure, list, printEnv } from '../../_lib/admin.mjs';

const redirectUris = [`http://localhost:${process.env.PORT ?? 3000}/auth/callback`];
const application = await ensure('/admin/clients', (c) => c.name === 'Approvals desk', {
  name: 'Approvals desk',
  redirectUris,
  // A public application signs in with PKCE and has no secret to keep.
  isConfidential: false,
  // jit:approve lets the token of an approver list and decide requests.
  scopes: ['openid', 'profile', 'email', 'jit:approve'],
});
// A second run with another port replaces the redirect address.
await call('PATCH', `/admin/clients/${application.clientId}`, { redirectUris });

// An approver needs the permission jit.approve, and nothing else.
const role = await ensure('/admin/roles', (r) => r.slug === 'agent-reviewer', {
  name: 'Agent reviewer',
  slug: 'agent-reviewer',
  description: 'May approve and deny the requests of agents.',
});
await call('PUT', `/admin/roles/${role.id}/permissions`, { permissions: ['jit.approve'] });

// Adds the role to one person, and keeps the other roles of that person.
const email = process.env.APPROVER_EMAIL;
if (email) {
  const approver = (await list('/admin/users')).find((u) => u.email === email);
  if (!approver) throw new Error(`No user with the email address ${email}.`);
  await call('POST', `/admin/roles/${role.id}/users`, { userId: approver.id });
  console.log(`${email} holds the role "${role.name}".`);
}

console.log(`The application "${application.name}" and the role "${role.name}" are ready.`);
printEnv({ LUMOAUTH_CLIENT_ID: application.clientId });
