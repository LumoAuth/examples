// Turns on Google as a social provider of the organization, through the Admin API.
//
//   node sign-in/social/setup.mjs
//
// It reads GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, the OAuth client that you
// created at Google. The API key needs admin:social:read and admin:social:write.
import { call, ensure } from '../../_lib/admin.mjs';

const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET } = process.env;
if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET) {
  console.error('Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET first.');
  process.exit(1);
}

// Each provider type exists once in an organization, so a second run finds it.
const provider = await ensure('/admin/social-providers', (item) => item.provider === 'google', {
  provider: 'google',
  displayName: 'Google',
  clientId: GOOGLE_CLIENT_ID,
  clientSecret: GOOGLE_CLIENT_SECRET,
  enabled: true,
});

// A provider that was turned off in the portal is not offered on the sign-in page.
if (!provider.enabled) await call('POST', `/admin/social-providers/${provider.id}/enable`);

// The list answers with a short form of each provider. The full form has the callback URL.
const google = (await call('GET', `/admin/social-providers/${provider.id}`)).data;
console.log(`google: ${google.enabled ? 'on' : 'off'}, offered to applications: ${google.enableForOAuthApps ? 'yes' : 'no'}`);
console.log(`Add this redirect URI to the OAuth client at Google: ${google.callbackUrl}`);
