// An agent of another platform gets a token for your tickets API. The
// platform signs a grant, and LumoAuth exchanges it. Nobody registered the
// agent, and the agent holds no secret from you.
//
//   node agents/workload-authorization-grant/js/platform-agent.mjs
import { randomUUID } from 'node:crypto';
import { issuerFor, verifyAccessToken } from '@lumoauth/agent';
import { importPKCS8, SignJWT } from 'jose';

const issuer = issuerFor(process.env.LUMOAUTH_URL ?? 'https://app.lumoauth.dev', process.env.LUMOAUTH_ORG_ID);
const tickets = 'https://tickets.example.com/mcp';

// The part of the platform: a short statement about one of its agents, signed
// with the key of the platform. It names your organization as the audience.
const platformKey = await importPKCS8(process.env.PLATFORM_PRIVATE_KEY, 'RS256');
const signGrant = (claims = {}) =>
  new SignJWT({ nickname: 'Ticket helper', ...claims })
    .setProtectedHeader({ typ: 'oauth-wag+jwt', alg: 'RS256', kid: process.env.PLATFORM_KEY_ID })
    .setIssuer('https://agents.platform.example')
    .setSubject('agent-7f3a')
    .setAudience(issuer)
    .setJti(randomUUID())
    .setIssuedAt()
    .setExpirationTime('2 minutes')
    .sign(platformKey);

// The part of the agent: it sends the grant, with the one API that it will
// call. The grant is the credential, so there is no client ID and no secret.
async function redeem(grant, resource) {
  const response = await fetch(`${issuer}/oauth/token`, {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: grant, resource }),
  });
  return response.json();
}

// 1. The first grant of an agent adds the agent to your organization.
const grant = await signGrant();
const token = await redeem(grant, tickets);
if (!token.access_token) throw new Error(`${token.error}: ${token.error_description}`);
console.log(`token: ${token.token_type}, ${token.expires_in} s, scope ${token.scope}`);

// 2. Your API verifies the token as it verifies the token of every agent.
const claims = await verifyAccessToken(token.access_token, { issuer, resource: tickets });
console.log(`tickets API: accepted, agent ${claims.client_id}, scope ${claims.scope}`);

// 3. A claim of the platform gives more scopes, by the rule of your registration.
const member = await redeem(await signGrant({ roles: ['databases-team'] }), tickets);
console.log(`with the role databases-team: ${member.scope}`);

// 4. A grant works once, and only for the APIs that you listed.
console.log(`the same grant again: ${(await redeem(grant, tickets)).error}`);
console.log(`another API: ${(await redeem(await signGrant(), 'https://billing.example.com')).error}`);
