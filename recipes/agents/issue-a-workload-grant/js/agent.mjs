// Your agent gets a token for the API of a partner. LumoAuth signs a grant
// for the agent, and the authorization server of the partner exchanges it.
// The agent holds no secret from the partner.
//
//   node agents/issue-a-workload-grant/js/agent.mjs
import { issuerFor, LumoAgent, verifyAccessToken } from '@lumoauth/agent';

const issuer = issuerFor(process.env.LUMOAUTH_URL ?? 'https://app.lumoauth.dev', process.env.LUMOAUTH_ORG_ID);
const partner = process.env.PARTNER_ISSUER;
const tickets = 'https://tickets.example.com/mcp';

async function post(endpoint, parameters) {
  const response = await fetch(endpoint, { method: 'POST', body: new URLSearchParams(parameters) });
  return response.json();
}

// 1. The agent signs in to its own organization. It asks for no scope: a
//    token with fewer scopes cannot request a grant.
//    Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
const agent = new LumoAgent();
const ownToken = await agent.getAccessToken();

// 2. It asks LumoAuth for a grant for the authorization server of the partner.
//    The own token of the agent is the credential.
const requestGrant = (scope) =>
  post(`${issuer}/oauth/token`, {
    grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
    requested_token_type: 'urn:ietf:params:oauth:token-type:wag',
    audience: partner,
    subject_token: ownToken,
    subject_token_type: 'urn:ietf:params:oauth:token-type:access_token',
    scope,
  });
const issued = await requestGrant('tickets:read');
if (!issued.access_token) throw new Error(`${issued.error}: ${issued.error_description}`);
const grant = issued.access_token; // a grant, not an access token
console.log(`grant: valid for ${issued.expires_in} s, scope ${issued.scope}`);

// 3. The metadata of the partner names its token endpoint (RFC 8414).
const { origin, pathname } = new URL(partner);
const metadata = await (await fetch(`${origin}/.well-known/oauth-authorization-server${pathname.replace(/\/$/, '')}`)).json();
if (metadata.issuer !== partner) throw new Error('The metadata belongs to another issuer.');

// 4. The agent sends the grant there, with the one API that it will call.
const redeem = () =>
  post(metadata.token_endpoint, {
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion: grant,
    resource: tickets,
  });
const token = await redeem();
if (!token.access_token) throw new Error(`${token.error}: ${token.error_description}`);
console.log(`token of the partner: ${token.token_type}, ${token.expires_in} s, scope ${token.scope}`);

// 5. The API of the partner trusts its own authorization server, not yours.
const claims = await verifyAccessToken(token.access_token, { issuer: partner, resource: tickets });
console.log(`tickets API of the partner: accepted, scope ${claims.scope}`);

// 6. A grant works once, and it never holds a scope that you did not list.
console.log(`the same grant again: ${(await redeem()).error}`);
console.log(`a scope that is not listed: ${(await requestGrant('tickets:delete')).error}`);
