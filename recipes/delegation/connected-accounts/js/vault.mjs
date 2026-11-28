// An agent gets a Google Calendar token of one person from the Token Vault,
// and reads the calendars of that person.
//
//   node delegation/connected-accounts/js/vault.mjs
import { LumoAgent } from '@lumoauth/agent';

const api = `${process.env.LUMOAUTH_URL ?? 'https://app.lumoauth.dev'}/orgs/${process.env.LUMOAUTH_ORG_ID}/api/v1`;

// Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
// The agent never holds the Google credentials of the person.
const agent = new LumoAgent();
const headers = { Authorization: `Bearer ${await agent.getAccessToken()}`, 'Content-Type': 'application/json' };

// The connections that this agent may use.
const { connections } = await (await fetch(`${api}/agents/me/connections`, { headers })).json();
for (const c of connections) console.log(`connection: ${c.name} (${c.provider}), ${c.linked_users} linked`);

// A short-lived token of the connection, for one person. LumoAuth keeps the
// refresh token, and refreshes the access token when needed.
const person = process.env.PERSON;
const answer = await fetch(`${api}/agents/me/connections/${process.env.CONNECTION_ID}/token`, {
  method: 'POST',
  headers,
  body: JSON.stringify({ user_id: person }),
});
const token = await answer.json();
if (!answer.ok) {
  console.log(`token for ${person}: refused (${token.error})`);
  process.exit(1);
}
console.log(`token for ${person}: expires ${token.expires_at}`);

// The agent calls Google with the token of the person.
const calendars = await fetch('https://www.googleapis.com/calendar/v3/users/me/calendarList', {
  headers: { Authorization: `Bearer ${token.access_token}` },
});
console.log(`calendars: ${(await calendars.json()).items.length}`);
