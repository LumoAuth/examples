// Switches SCIM provisioning on and sets a new provisioning token. The token
// is what you give to the identity provider. Run it again to replace the token.
//
//   node b2b/scim-from-an-identity-provider/setup.mjs
//
// The API key needs the scope admin:settings:write.
import { randomBytes } from 'node:crypto';
import { api, call, printEnv } from '../../_lib/admin.mjs';

// LumoAuth stores only a hash of the token, so this is the one time to read it.
const token = randomBytes(32).toString('base64url');
await call('PATCH', '/admin/settings/scim', { inbound: { enabled: true, bearer_token: token } });

console.log('SCIM provisioning is on. Give the identity provider this address and the token:');
console.log(`  ${api}/scim2.0`);
printEnv({ SCIM_TOKEN: token });
