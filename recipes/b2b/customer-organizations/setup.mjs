// Creates what the recipe needs: the account of the person who signs up for
// Northwind Labs. Run it again at any time.
//
//   node b2b/customer-organizations/setup.mjs
//
// The API key needs the scope admin:users:write.
import { randomBytes } from 'node:crypto';
import { ensure, printEnv } from '../../_lib/admin.mjs';

const email = 'sam.rivera@northwind.example.com';
const user = await ensure('/admin/users', (u) => u.email === email, {
  email,
  name: 'Sam Rivera',
  // In your product the person chooses the password at sign-up.
  password: `${randomBytes(18).toString('base64url')}#Aa1`,
  emailVerified: true,
});

console.log(`The account ${email} is ready.`);
printEnv({ SIGNUP_USER_ID: user.id });
