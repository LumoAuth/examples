// Turns on a social provider of the organization, through the Admin API.
//
//   node sign-in/social/setup.mjs
//
// It reads PROVIDER_CLIENT_ID and PROVIDER_CLIENT_SECRET, the OAuth client that
// you created at the provider. The provider is Google, or the OpenID Connect
// provider of OIDC_ISSUER. The API key needs admin:social:read and
// admin:social:write.
import { call, ensure } from '../../_lib/admin.mjs';

const { PROVIDER_CLIENT_ID, PROVIDER_CLIENT_SECRET, OIDC_ISSUER, PROVIDER_NAME = 'Keycloak' } = process.env;
if (!PROVIDER_CLIENT_ID || !PROVIDER_CLIENT_SECRET) {
  console.error('Set PROVIDER_CLIENT_ID and PROVIDER_CLIENT_SECRET first.');
  process.exit(1);
}

let settings = { provider: 'google', displayName: 'Google' };
if (OIDC_ISSUER) {
  // LumoAuth knows the addresses of Google. Another provider lists its own
  // in its discovery document.
  const response = await fetch(`${OIDC_ISSUER.replace(/\/+$/, '')}/.well-known/openid-configuration`);
  if (!response.ok) throw new Error(`The discovery document of ${OIDC_ISSUER} answered ${response.status}`);
  const found = await response.json();
  settings = {
    provider: 'oidc',
    displayName: PROVIDER_NAME,
    issuerUrl: found.issuer,
    authorizationUrl: found.authorization_endpoint,
    tokenUrl: found.token_endpoint,
    userInfoUrl: found.userinfo_endpoint,
    requestedScopes: ['openid', 'profile', 'email'],
  };
}

// Each provider type exists once in an organization, so a second run finds it.
const entry = await ensure('/admin/social-providers', (item) => item.provider === settings.provider, {
  ...settings,
  clientId: PROVIDER_CLIENT_ID,
  clientSecret: PROVIDER_CLIENT_SECRET,
  enabled: true,
});

// A provider that was turned off in the portal is not offered on the sign-in page.
if (!entry.enabled) await call('POST', `/admin/social-providers/${entry.id}/enable`);

// The list answers with a short form of each provider. The full form has the callback URL.
const provider = (await call('GET', `/admin/social-providers/${entry.id}`)).data;
console.log(`${provider.provider}: ${provider.enabled ? 'on' : 'off'}, offered to applications: ${provider.enableForOAuthApps ? 'yes' : 'no'}`);
console.log(`Add this redirect URI to the OAuth client at ${settings.displayName}: ${provider.callbackUrl}`);
