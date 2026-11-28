// Creates three test users with addresses at contractors.example.com, so that
// the list of the recipe has more than one page. Run it again at any time.
//
//   node operations/any-endpoint/setup.mjs
//
// The API key needs the scope admin:users:write.
import { randomBytes } from 'node:crypto';
import { ensure, printEnv } from '../../_lib/admin.mjs';

for (const [email, name] of [
  ['ana.ortiz@contractors.example.com', 'Ana Ortiz'],
  ['ben.okafor@contractors.example.com', 'Ben Okafor'],
  ['chloe.park@contractors.example.com', 'Chloe Park'],
]) {
  await ensure('/admin/users', (u) => u.email === email, {
    email,
    name,
    // The recipe never signs in as these users, so nobody needs the password.
    password: `${randomBytes(18).toString('base64url')}#Aa1`,
    emailVerified: true,
  });
}

console.log('Three users at contractors.example.com are ready.');
printEnv({ SEARCH: '@contractors.example.com' });
