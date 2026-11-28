// Creates five test users for the test of the password spraying rule.
// Run it in a sandbox organization. Run it again at any time.
//
//   node operations/alerts-and-threats/setup.mjs
//
// The API key needs the scope admin:users:write.
import { randomBytes } from 'node:crypto';
import { ensure, org, url } from '../../_lib/admin.mjs';

for (let n = 1; n <= 5; n++) {
  const email = `spray-test-${n}@example.com`;
  await ensure('/admin/users', (u) => u.email === email, {
    email,
    name: `Spray Test ${n}`,
    // Nobody signs in as these users: the test needs failed sign-ins only.
    password: `${randomBytes(18).toString('base64url')}#Aa1`,
    emailVerified: true,
  });
  console.log(`ready: ${email}`);
}

console.log(`\nSign-in page: ${url}/orgs/${org}/login`);
