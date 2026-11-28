// An agent signs in with a private key in place of a secret.
//
//   node agents/key-instead-of-secret/js/agent.mjs
import { ClientAssertionSigner, LumoAgent } from '@lumoauth/agent';

// The signer holds the private key. The key ID tells LumoAuth which of the
// registered public keys verifies the signature.
const signer = ClientAssertionSigner.fromPem(process.env.AGENT_PRIVATE_KEY, { keyId: process.env.AGENT_KEY_ID });
console.log(`key: ${signer.keyId} (${signer.algorithm})`);

// Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID and AGENT_CLIENT_ID.
const agent = new LumoAgent({ privateKey: signer });

// For each token request the agent signs a new assertion, a JWT that is
// valid for 60 seconds and for one use. No secret is sent.
await agent.authenticate();
console.log(`token scope: ${agent.tokenScopes.join(' ')}`);

// The token works like the token of any other agent.
const me = await agent.getCurrentAgent();
console.log(`agent: ${me.identity.agent_id} (${me.identity.status})`);
