// Gets an access token for this API, to try the routes with curl. You sign in
// in the browser, so the token names you. Uses the device authorization grant.
//
//   npm run --silent token
import { BackendAuthModule } from '@lumoauth/backend';

const auth = new BackendAuthModule({
  baseUrl: process.env.LUMOAUTH_URL,
  orgId: process.env.LUMOAUTH_ORG_ID,
  clientId: process.env.LUMOAUTH_CLIENT_ID,
});

const start = await auth.deviceAuthorization({ scope: 'openid', resource: process.env.API_AUDIENCE });
// On stderr, so that only the token reaches stdout.
console.error(`Open ${start.verificationUriComplete ?? start.verificationUri}\nand confirm the code ${start.userCode}.`);
const tokens = await auth.pollDeviceToken(start.deviceCode, start);
console.log(tokens.access_token);
