// Creates the test user that the batch job asks about. Run it again at any
// time.
//
//   node operations/rate-limits/setup.mjs
//
// The API key needs the scope admin:users:write.
import { randomBytes } from 'node:crypto';
import { ensure, printEnv } from '../../_lib/admin.mjs';

const user = await ensure('/admin/users', (u) => u.email === 'rate-limit-user@example.com', {
  email: 'rate-limit-user@example.com',
  name: 'Riley Rivera',
  // The recipe never signs in as this user, so nobody needs the password.
  password: `${randomBytes(18).toString('base64url')}#Aa1`,
  emailVerified: true,
});

console.log(`User ${user.email} is ready.`);
printEnv({ USER_ID: user.id });
