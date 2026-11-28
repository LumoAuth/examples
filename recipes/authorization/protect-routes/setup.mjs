// Creates what the recipe needs: the permission documents.edit, a role that
// holds it, and gives the role to the person who tests as the editor. Run it
// again at any time.
//
//   EDITOR_EMAIL=erin@example.com node authorization/protect-routes/setup.mjs
//
// The API key needs the scopes admin:permissions:write, admin:roles:write,
// admin:users:read and admin:users:write.
import { call, ensure, list } from '../../_lib/admin.mjs';

const email = process.env.EDITOR_EMAIL;
if (!email) {
  console.error('Set EDITOR_EMAIL to the email address of an existing user.');
  process.exit(1);
}

const permission = await ensure('/admin/permissions', (p) => p.slug === 'documents.edit', {
  name: 'Edit documents',
  slug: 'documents.edit',
  description: 'Change the text of a document.',
});

const role = await ensure('/admin/roles', (r) => r.slug === 'content-editor', {
  name: 'Content editor',
  slug: 'content-editor',
  description: 'May edit documents.',
});
await call('PUT', `/admin/roles/${role.id}/permissions`, { permissions: [permission.slug] });

const editor = (await list(`/admin/users?search=${encodeURIComponent(email)}`)).find((u) => u.email === email);
if (!editor) {
  console.error(`No user has the email address ${email}.`);
  process.exit(1);
}
const roles = (await call('GET', `/admin/users/${editor.id}/roles`)).data ?? [];
if (!roles.some((r) => r.slug === role.slug)) {
  await call('POST', `/admin/users/${editor.id}/roles`, { roleSlug: role.slug });
}

console.log(`${email} holds the role ${role.slug}, which holds ${permission.slug}.`);
