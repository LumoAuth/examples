// Creates the test person of the recipe, Sam Taylor, with a password that
// you choose. The recipe erases this person at the end, so run the script
// again for each new try.
//
//   PRIVACY_USER_PASSWORD='…' node operations/privacy-requests/setup.mjs
//
// The API key needs the scope admin:users:write.
import { ensure, org, printEnv, url } from '../../_lib/admin.mjs';

const password = process.env.PRIVACY_USER_PASSWORD;
if (!password) {
  console.error('Set PRIVACY_USER_PASSWORD to the password that the test person signs in with.');
  process.exit(1);
}

const user = await ensure('/admin/users', (u) => u.email === 'privacy-user@example.com', {
  email: 'privacy-user@example.com',
  name: 'Sam Taylor',
  password,
  emailVerified: true,
});

console.log(`User ${user.email} is ready.`);
console.log(`Sign in as this person at ${url}/orgs/${org}/login`);
printEnv({ PRIVACY_USER_ID: user.id });
