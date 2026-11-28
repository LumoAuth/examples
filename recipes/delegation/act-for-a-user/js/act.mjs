// An agent exchanges the token of a person for a token in which it acts for
// that person.
//
//   node delegation/act-for-a-user/js/act.mjs
import { LumoAgent, decodeJwt } from '@lumoauth/agent';

const calendarApi = process.env.CALENDAR_API_URL ?? 'https://calendar.example.com';

// Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
const agent = new LumoAgent();

// The token that your app received when the person signed in and allowed calendar:read.
agent.delegation.setUserToken('jordan', process.env.USER_ACCESS_TOKEN);

// The person is the subject, the agent is the actor. The scope can only
// shrink, and the resource names the API that will receive the token.
const token = await agent.delegation.exchange('jordan', ['calendar:read'], { resource: calendarApi });

// What the calendar API reads after it has verified the token.
const { claims } = decodeJwt(token);
console.log(`subject: ${claims.sub} (the person)`);
console.log(`actor: ${claims.act.sub} (the agent)`);
