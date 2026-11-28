// Point the SDK at the custom domain of your organization, and compare its
// addresses with the discovery document that LumoAuth serves there.
//
//   node sign-in/custom-domain/js/domain.mjs
import { AuthModule } from '@lumoauth/client';

// One option. With a custom domain, no address carries /orgs/<organization>,
// and the base URL and the organization are not used. Without one, the SDK
// uses the platform address.
const auth = new AuthModule({
  customDomain: process.env.LUMOAUTH_CUSTOM_DOMAIN || undefined,
  baseUrl: process.env.LUMOAUTH_URL,
  orgId: process.env.LUMOAUTH_ORG_ID,
  clientId: process.env.LUMOAUTH_CLIENT_ID,
});

const issuer = auth.address.issuer;
const { url } = await auth.buildAuthorizationUrl({ redirectUri: 'http://localhost:3000/auth/callback' });
const signIn = url.split('?')[0];
console.log(`Issuer: ${issuer}`);
console.log(`Sign-in address: ${signIn}`);

// The issuer names the place of the discovery document, on both kinds of address.
const discovery = `${issuer}/.well-known/openid-configuration`;
const metadata = await (await fetch(discovery)).json();
console.log(`Discovery document: ${discovery}`);
console.log(`Same issuer in the discovery document: ${metadata.issuer === issuer ? 'yes' : 'no'}`);
console.log(`Same sign-in address in the discovery document: ${metadata.authorization_endpoint === signIn ? 'yes' : 'no'}`);
