// An agent binds its token to a key that it creates at start, and proves
// with each call that it holds that key.
//
//   node agents/dpop-bound-agent-tokens/js/agent.mjs
import { DpopProofSigner, LumoAgent, fetchWithDpop } from '@lumoauth/agent';

// 1. A new key for this process. It stays in memory and is never stored.
const signer = DpopProofSigner.generate();

// Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
const agent = new LumoAgent({ dpop: signer });

// 2. The token request carries a proof, so LumoAuth binds the token to the key.
const token = await agent.authenticate();
console.log(`token type: ${agent.tokenType}`);
console.log(`key thumbprint: ${signer.thumbprint}`);

// 3. A call with the token and a new proof. The proof names the method, the
//    address and the token, so it is of no use for another call.
const url = `${agent.baseUrl}/orgs/${agent.orgId}/api/v1/agents/me`;
const withProof = await fetchWithDpop(fetch, url, { method: 'GET' }, signer, { accessToken: token });
console.log(`with a proof: ${withProof.status}`);

// 4. The same token without a proof, as a thief would send it.
const withoutProof = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
console.log(`without a proof: ${withoutProof.status}`);
