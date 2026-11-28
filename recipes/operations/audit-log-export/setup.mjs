// Creates the test user of the recipe. Run it again at any time.
//
//   node operations/audit-log-export/setup.mjs
//
// The API key needs the scope admin:users:write.
import { randomBytes } from 'node:crypto';
import { ensure, org, printEnv, url } from '../../_lib/admin.mjs';

const user = await ensure('/admin/users', (u) => u.email === 'audit-user@example.com', {
  email: 'audit-user@example.com',
  name: 'Maya Chen',
  // Nobody signs in as this user: the recipe needs a failed sign-in only.
  password: `${randomBytes(18).toString('base64url')}#Aa1`,
  emailVerified: true,
});

console.log(`The user ${user.email} is ready.`);
console.log(`Now make one failed sign-in: open ${url}/orgs/${org}/login,`);
console.log(`enter ${user.email} and any wrong password.`);
printEnv({ AUDIT_USER_ID: user.id });
