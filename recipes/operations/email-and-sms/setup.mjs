// Creates a test user who receives the sign-in link, and finds the client ID
// of the Starter App, which the link request names. Run it again at any time.
//
//   node operations/email-and-sms/setup.mjs
//
// The API key needs the scopes admin:users:write and admin:clients:read.
// Put an address of your own mailbox in TEST_EMAIL to read the message there.
import { randomBytes } from 'node:crypto';
import { ensure, list, printEnv } from '../../_lib/admin.mjs';

const email = process.env.TEST_EMAIL ?? 'email-template-user@example.com';
const user = await ensure('/admin/users', (u) => u.email === email, {
  email,
  name: 'Maya Chen',
  // The link signs the user in, so nobody needs the password.
  password: `${randomBytes(18).toString('base64url')}#Aa1`,
  emailVerified: true,
});

const starter = (await list('/admin/clients')).find((c) => c.name === 'Starter App');
if (!starter) {
  console.error('No application named "Starter App". Set CLIENT_ID to the client ID of another application.');
  process.exit(1);
}

console.log(`User ${user.email} is ready.`);
printEnv({ TEST_EMAIL: user.email, CLIENT_ID: starter.clientId });
