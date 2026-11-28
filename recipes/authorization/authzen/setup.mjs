// Creates what the recipe needs: a permission, a role that holds it, and two
// test users. One user gets the role. Run it again at any time.
//
//   node authorization/authzen/setup.mjs
//
// The API key needs the scopes admin:permissions:write, admin:roles:write
// and admin:users:write.
import { randomBytes } from 'node:crypto';
import { call, ensure, printEnv } from '../../_lib/admin.mjs';

// AuthZEN asks with a resource type and an action. LumoAuth reads the two as
// the permission "<resource type>.<action>".
const permission = await ensure('/admin/permissions', (p) => p.slug === 'report.publish', {
  name: 'Publish a report',
  slug: 'report.publish',
  description: 'Make a report visible to every reader.',
});

const role = await ensure('/admin/roles', (r) => r.slug === 'report-publisher', {
  name: 'Report publisher',
  slug: 'report-publisher',
  description: 'May publish reports.',
});
await call('PUT', `/admin/roles/${role.id}/permissions`, { permissions: [permission.slug] });

const user = (email, name) =>
  ensure('/admin/users', (u) => u.email === email, {
    email,
    name,
    // The recipe never signs in as these users, so nobody needs the password.
    password: `${randomBytes(18).toString('base64url')}#Aa1`,
    emailVerified: true,
  });

const publisher = await user('report-publisher@example.com', 'Maya Chen');
const intern = await user('report-intern@example.com', 'Noah Kim');
await call('PUT', `/admin/users/${publisher.id}/roles`, { roles: [role.slug] });

console.log(`Permission ${permission.slug}, role ${role.slug}, and two users are ready.`);
printEnv({ PUBLISHER_USER_ID: publisher.id, INTERN_USER_ID: intern.id });
