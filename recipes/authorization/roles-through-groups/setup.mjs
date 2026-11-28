// Creates what the recipe needs: a permission, a role that holds it, and one
// test user who holds no role. Run it again at any time.
//
//   node authorization/roles-through-groups/setup.mjs
//
// The API key needs the scopes admin:permissions:write, admin:roles:write
// and admin:users:write.
import { randomBytes } from 'node:crypto';
import { call, ensure, printEnv } from '../../_lib/admin.mjs';

const permission = await ensure('/admin/permissions', (p) => p.slug === 'invoices.approve', {
  name: 'Approve invoices',
  slug: 'invoices.approve',
  description: 'Approve an invoice for payment.',
});

const role = await ensure('/admin/roles', (r) => r.slug === 'invoice-approver', {
  name: 'Invoice approver',
  slug: 'invoice-approver',
  description: 'May approve invoices.',
});
await call('PUT', `/admin/roles/${role.id}/permissions`, { permissions: [permission.slug] });

const analyst = await ensure('/admin/users', (u) => u.email === 'finance-analyst@example.com', {
  email: 'finance-analyst@example.com',
  name: 'Maya Chen',
  // The recipe never signs in as this user, so nobody needs the password.
  password: `${randomBytes(18).toString('base64url')}#Aa1`,
  emailVerified: true,
});

console.log(`Permission ${permission.slug}, role ${role.slug}, and one user are ready.`);
printEnv({ ROLE_ID: role.id, ANALYST_USER_ID: analyst.id });
