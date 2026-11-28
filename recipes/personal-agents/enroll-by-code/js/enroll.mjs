// Enroll an agent with a code: the agent creates its own key, a person
// approves the code in the portal, and the agent signs in with that key.
//
//   node personal-agents/enroll-by-code/js/enroll.mjs
//
// The program needs no API key and no administrator token.
import { ClientAssertionSigner, DpopProofSigner, LumoAgent } from '@lumoauth/agent';

const baseUrl = process.env.LUMOAUTH_URL ?? 'https://app.lumoauth.dev';
const orgId = process.env.LUMOAUTH_ORG_ID;
const enrollments = `${baseUrl}/orgs/${orgId}/api/v1/agents/enrollments`;

const post = (url, body) =>
  fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

// 1. The agent creates its key pair. Only the public key leaves the machine.
//    A real agent keeps signer.privateKeyPem in a file that only its user
//    can read; this program keeps it in memory.
const signer = ClientAssertionSigner.generate('ES256');

// 2. Start the enrollment with the public key and the capabilities that the
//    agent asks for. The approval page decides the risk from each scope.
const started = await post(enrollments, {
  name: 'Report builder on maya-laptop',
  host: 'other',
  host_label: 'maya-laptop',
  jwks: signer.jwks,
  capabilities: [
    { scope: 'files:read', risk: 'read', label: 'Read files', checked: true },
    { scope: 'files:write', risk: 'write', label: 'Create and change files' },
  ],
});
const enrollment = await started.json();
if (started.status !== 201) throw new Error(`start answered ${started.status}: ${JSON.stringify(enrollment)}`);

// 3. Show the person where to go, the code and the key fingerprint. The
//    enrollment code stays secret: only the poll uses it.
console.log(`Open ${enrollment.verification_uri_complete}`);
console.log(`Check code ${enrollment.user_code} and key ${enrollment.key_fingerprint}, then approve.`);

// 4. Poll until the person decides, as in the device authorization grant.
let interval = enrollment.interval;
let result;
for (;;) {
  await new Promise((resolve) => setTimeout(resolve, interval * 1000));
  const answer = await post(`${enrollments}/token`, { enrollment_code: enrollment.enrollment_code });
  const body = await answer.json();
  if (answer.status === 200) {
    result = body;
    break;
  }
  if (body.error === 'slow_down') interval += 5;
  else if (body.error !== 'authorization_pending') throw new Error(`enrollment ended: ${body.error}`);
}
console.log(`approved: agent ${result.agent_id}, granted ${result.capabilities.join(', ')}`);

// 5. Sign in as the new agent: a client assertion signed with its key
//    (private_key_jwt), and a DPoP proof, because the token is bound to a key.
const agent = new LumoAgent({
  baseUrl,
  orgId,
  clientId: result.client_id,
  privateKey: signer,
  dpop: DpopProofSigner.generate(),
});
await agent.getAccessToken();
console.log(`signed in: token type ${agent.tokenType}, scopes ${agent.tokenScopes.join(' ')}`);
