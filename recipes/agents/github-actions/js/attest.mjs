// Runs inside a GitHub Actions job: exchange the OIDC token of the job for a
// LumoAuth token of the agent. The workflow file runs it with
//
//   node attest.mjs
import { attestWorkload } from '@lumoauth/agent';

const agentId = process.env.AGENT_ID;
const api = `${process.env.LUMOAUTH_URL}/orgs/${process.env.LUMOAUTH_ORG_ID}/api/v1`;

// 1. Ask GitHub for the OIDC token of this job. The audience is the address
//    of the agent, so the token is of no use for another agent or service.
//    GitHub sets the two ACTIONS_ variables when the job has id-token: write.
const request = new URL(process.env.ACTIONS_ID_TOKEN_REQUEST_URL);
request.searchParams.set('audience', `${api}/agents/${agentId}`);
const answer = await fetch(request, {
  headers: { Authorization: `Bearer ${process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}` },
});
const { value: githubToken } = await answer.json();

// 2. Send that token to the attestation endpoint of the agent. LumoAuth
//    checks the signature of GitHub, the audience, the repository and the branch.
let token;
try {
  token = await attestWorkload({ agentId, attestationToken: githubToken });
} catch (error) {
  // The answer never says which check failed. The audit log of the organization does.
  console.log(`refused: ${error.code}`);
  process.exit(1);
}
console.log(`workload: ${token.identity.subject}`);
console.log(`token: ${token.tokenType}, valid for ${token.expiresIn} seconds`);
console.log(`scope: ${token.scope}`);

// 3. Use the token like the token of any other agent.
const me = await fetch(`${api}/agents/me`, { headers: { Authorization: `Bearer ${token.accessToken}` } });
const { identity } = await me.json();
console.log(`agent: ${identity.agent_id} (${identity.status})`);
