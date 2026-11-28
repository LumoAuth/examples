// Lets applications register themselves: turns on dynamic client
// registration for the organization and sets one initial access token.
// Run it with `off` to turn registration off again.
//
//   node oauth/dynamic-client-registration/setup.mjs
//   node oauth/dynamic-client-registration/setup.mjs off
//
// The API key needs the scopes admin:settings:read and admin:settings:write.
import { randomBytes } from 'node:crypto';
import { call, printEnv } from '../../_lib/admin.mjs';

if (process.argv[2] === 'off') {
  await call('PATCH', '/admin/settings/authentication', { dynamic_client_registration_enabled: false, initial_access_tokens: [] });
  console.log('Dynamic client registration is off, and no initial access token is left.');
  process.exit(0);
}

// The token lets its holder register an application. LumoAuth stores only a
// hash of it, so this is the only copy. (A value of 64 hex characters would
// count as a hash already, so the token has another form.)
const token = `iat_${randomBytes(24).toString('base64url')}`;

// The list is replaced: LumoAuth never returns the stored tokens, so a
// script cannot add one to them. A new run makes the old token invalid.
await call('PATCH', '/admin/settings/authentication', { dynamic_client_registration_enabled: true, initial_access_tokens: [token] });

console.log('Dynamic client registration is on. Give the token only to those who may register.');
printEnv({ INITIAL_ACCESS_TOKEN: token });
