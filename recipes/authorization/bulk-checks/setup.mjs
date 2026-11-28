// Creates what the recipe needs: four permissions, a role that holds three of
// them, and one test user with the role. Run it again at any time.
//
//   node authorization/bulk-checks/setup.mjs
//
// The API key needs the scopes admin:permissions:write, admin:roles:write
// and admin:users:write.
import { randomBytes } from 'node:crypto';
import { call, ensure, printEnv } from '../../_lib/admin.mjs';

for (const [slug, name] of [
  ['documents.view', 'View documents'],
  ['documents.edit', 'Edit documents'],
  ['documents.delete', 'Delete documents'],
  ['documents.share', 'Share documents'],
]) {
  await ensure('/admin/permissions', (p) => p.slug === slug, { name, slug });
}

const role = await ensure('/admin/roles', (r) => r.slug === 'document-editor', {
  name: 'Document editor',
  slug: 'document-editor',
  description: 'May view, edit and share documents, and may not delete them.',
});
await call('PUT', `/admin/roles/${role.id}/permissions`, {
  permissions: ['documents.view', 'documents.edit', 'documents.share'],
});

const editor = await ensure('/admin/users', (u) => u.email === 'document-editor@example.com', {
  email: 'document-editor@example.com',
  name: 'Maya Chen',
  // The recipe never signs in as this user, so nobody needs the password.
  password: `${randomBytes(18).toString('base64url')}#Aa1`,
  emailVerified: true,
});
await call('PUT', `/admin/users/${editor.id}/roles`, { roles: [role.slug] });

console.log(`Four permissions, the role ${role.slug}, and one user are ready.`);
printEnv({ EDITOR_USER_ID: editor.id });
