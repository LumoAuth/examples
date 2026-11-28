// Creates the role that the invitation assigns: "Support agent". Run it
// again at any time.
//
//   node accounts/invitations/setup.mjs
//
// The API key needs the scope admin:roles:write.
import { ensure } from '../../_lib/admin.mjs';

const role = await ensure('/admin/roles', (r) => r.slug === 'support-agent', {
  name: 'Support agent',
  slug: 'support-agent',
  description: 'Answers the questions of customers.',
});

console.log(`The role "${role.name}" (${role.slug}) is ready.`);
