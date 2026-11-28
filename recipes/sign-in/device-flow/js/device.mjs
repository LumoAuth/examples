// Sign in from a command-line tool with the device flow. The tool shows a
// code, the person approves it in a browser on any device, and the tool
// receives the tokens.
//
//   node sign-in/device-flow/js/device.mjs
import { writeFileSync } from 'node:fs';
import { AuthModule } from '@lumoauth/client';

const api = `${process.env.LUMOAUTH_URL}/orgs/${process.env.LUMOAUTH_ORG_ID}/api/v1`;
const clientId = process.env.LUMOAUTH_CLIENT_ID;
const tokenFile = process.env.TOKEN_FILE ?? 'device-tokens.json';

// The SDK has no call for the device grant, so the first two requests are
// plain HTTP. Both endpoints take a form.
const post = async (path, fields) => {
  const response = await fetch(api + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(fields),
  });
  return { ok: response.ok, body: await response.json() };
};

// 1. Ask for a device code and show the person where to approve it.
const device = await post('/oauth/device_authorization', { client_id: clientId, scope: 'openid profile email' });
if (!device.ok) throw new Error(`device_authorization: ${device.body.error}`);
const { device_code, user_code, verification_uri, verification_uri_complete, expires_in } = device.body;
console.log(`Open ${verification_uri} and enter the code ${user_code}`);
console.log(`Or open ${verification_uri_complete}`);

// 2. Ask the token endpoint until the person has decided. LumoAuth answers
//    authorization_pending until then, and slow_down when the tool asks too often.
let interval = device.body.interval ?? 5;
console.log(`Waiting for approval. The code expires in ${expires_in} seconds.`);
let tokens;
while (!tokens) {
  await new Promise((resolve) => setTimeout(resolve, interval * 1000));
  const answer = await post('/oauth/token', {
    grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
    device_code,
    client_id: clientId,
  });
  if (answer.ok) {
    tokens = answer.body;
  } else if (answer.body.error === 'slow_down') {
    interval += 5;
    console.log(`slow_down: asking every ${interval} seconds now`);
  } else if (answer.body.error !== 'authorization_pending') {
    // access_denied: the person chose Deny. expired_token: nobody decided in time.
    console.log(`Sign-in ended: ${answer.body.error}`);
    process.exit(1);
  }
}

// 3. Keep the tokens in a file that only this user can read.
writeFileSync(tokenFile, JSON.stringify(tokens), { mode: 0o600 });
console.log(`Approved. The access token expires in ${tokens.expires_in} seconds. Tokens saved in ${tokenFile}`);

// 4. The SDK reads the profile, and gets a new access token with the
//    refresh token when the old one expires.
const auth = new AuthModule({ baseUrl: process.env.LUMOAUTH_URL, orgId: process.env.LUMOAUTH_ORG_ID, clientId });
const user = await auth.getUserInfo(tokens.access_token);
console.log(`Signed in as ${user.email}`);

const refreshed = await auth.refreshToken(tokens.refresh_token);
writeFileSync(tokenFile, JSON.stringify(refreshed), { mode: 0o600 });
console.log(`Refreshed. New access token for ${refreshed.expires_in} seconds, new refresh token: ${refreshed.refresh_token !== tokens.refresh_token ? 'yes' : 'no'}`);
