// An agent that works in the background asks a named person to approve, with
// the backchannel flow (CIBA), and polls for the token.
//
//   node approvals/async-authorization/js/agent.mjs
import { setTimeout as sleep } from 'node:timers/promises';
import { LumoAgent } from '@lumoauth/agent';

// Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
const agent = new LumoAgent();
const api = `${agent.baseUrl}/orgs/${agent.orgId}/api/v1`;
const person = process.env.USER_EMAIL;

// The SDK has no call for this flow, so the two requests are plain HTTP.
// The request names the person, a message for them, and the detail of the action.
const request = await fetch(`${api}/oauth/bc-authorize`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${await agent.getAccessToken()}` },
  body: new URLSearchParams({
    login_hint: person,
    binding_message: 'Send the Q3 report to the board list',
    authorization_details: JSON.stringify({ type: 'email_access', actions: ['send'], identifier: 'board@example.com' }),
    requested_ttl: '300',
  }),
}).then((response) => response.json());
if (!request.auth_req_id) throw new Error(`The request was refused: ${JSON.stringify(request)}`);
console.log(`request: sent to ${person}, valid for ${request.expires_in} seconds`);

// Poll the token endpoint until a person decides or the request ends.
let interval = request.interval;
let answer;
for (;;) {
  await sleep(interval * 1000);
  answer = await fetch(`${api}/oauth/token`, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'urn:openid:params:grant-type:ciba',
      auth_req_id: request.auth_req_id,
      client_id: process.env.AGENT_CLIENT_ID,
      client_secret: process.env.AGENT_CLIENT_SECRET,
    }),
  }).then((response) => response.json());
  if (answer.error === 'slow_down') interval += 5;
  else if (answer.error !== 'authorization_pending') break;
}

if (answer.error) {
  // access_denied: a person refused. expired_token: nobody decided in time.
  console.log(`decision: ${answer.error}`);
  process.exit(1);
}

// The token is for exactly the approved detail. It names the person and the agent.
const claims = JSON.parse(Buffer.from(answer.access_token.split('.')[1], 'base64url'));
console.log('decision: approved');
console.log(`token: valid for ${answer.expires_in} seconds`);
console.log(`detail: ${JSON.stringify(answer.authorization_details[0])}`);
console.log(`subject: ${claims.sub}`);
console.log(`actor: ${claims.permissions.act.sub}`);
