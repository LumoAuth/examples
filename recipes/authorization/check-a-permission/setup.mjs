// Creates what the recipe needs: a permission, a role that holds it, and two
// test users. One user gets the role. Run it again at any time.
//
//   node authorization/check-a-permission/setup.mjs
//
// The API key needs the scopes admin:permissions:write, admin:roles:write
// and admin:users:write.
import { randomBytes } from 'node:crypto';
import { call, ensure, printEnv } from '../../_lib/admin.mjs';

const permission = await ensure('/admin/permissions', (p) => p.slug === 'documents.edit', {
  name: 'Edit documents',
  slug: 'documents.edit',
  description: 'Change the text of a document.',
});

const role = await ensure('/admin/roles', (r) => r.slug === 'editor', {
  name: 'Editor',
  slug: 'editor',
  description: 'May read and edit documents.',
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

const editor = await user('editor@example.com', 'Erin Editor');
const reader = await user('reader@example.com', 'Riley Reader');
await call('PUT', `/admin/users/${editor.id}/roles`, { roles: [role.slug] });

console.log(`Permission ${permission.slug}, role ${role.slug}, and two users are ready.`);
printEnv({ EDITOR_USER_ID: editor.id, READER_USER_ID: reader.id });
