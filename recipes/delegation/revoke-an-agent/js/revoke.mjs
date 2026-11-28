// Your app ends the access of an agent to one person: it revokes the refresh
// token of that person. Every token that the agent got for the person stops.
//
//   node delegation/revoke-an-agent/js/revoke.mjs
import { LumoAgent } from '@lumoauth/agent';

const api = `${process.env.LUMOAUTH_URL ?? 'https://app.lumoauth.dev'}/orgs/${process.env.LUMOAUTH_ORG_ID}/api/v1`;
const form = (fields) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(fields),
});

// Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
const agent = new LumoAgent();
agent.delegation.setUserToken('jordan', process.env.USER_ACCESS_TOKEN);
const delegated = await agent.delegation.exchange('jordan', ['calendar:read']);

// The agent asks LumoAuth whether its token for the person still works.
async function status(token) {
  const answer = await fetch(
    `${api}/oauth/introspect`,
    form({ token, client_id: process.env.AGENT_CLIENT_ID, client_secret: process.env.AGENT_CLIENT_SECRET }),
  );
  return (await answer.json()).active ? 'active' : 'inactive';
}
console.log(`token of the agent for the person: ${await status(delegated)}`);

// The app received the refresh token at sign-in, so the app revokes it: a
// client can revoke only its own tokens. Acme Calendar is a public
// application, so its client ID is enough.
await fetch(
  `${api}/oauth/revoke`,
  form({ token: process.env.USER_REFRESH_TOKEN, token_type_hint: 'refresh_token', client_id: process.env.LUMOAUTH_CLIENT_ID }),
);
console.log('the app revoked the refresh token of the person');
console.log(`token of the agent for the person: ${await status(delegated)}`);

// The access token of the person ended with the refresh token.
try {
  await agent.delegation.exchange('jordan', ['calendar:read']);
  console.log('new exchange: granted');
} catch (error) {
  console.log(`new exchange: refused (${error.code})`);
}
