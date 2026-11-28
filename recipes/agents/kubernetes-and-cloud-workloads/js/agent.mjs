// A workload exchanges the token of its platform for a LumoAuth token of the
// agent. In a pod, the manifest sets the variables and mounts the token file.
//
//   node agents/kubernetes-and-cloud-workloads/js/agent.mjs
import { readFile } from 'node:fs/promises';
import { attestWorkload } from '@lumoauth/agent';

const agentId = process.env.AGENT_ID;
const api = `${process.env.LUMOAUTH_URL}/orgs/${process.env.LUMOAUTH_ORG_ID}/api/v1`;

// 1. Read the token of the platform. On Kubernetes it is a file that the
//    kubelet renews. On another platform, only this step changes.
const tokenFile = process.env.WORKLOAD_TOKEN_FILE ?? '/var/run/secrets/lumoauth/token';
const platformToken = (await readFile(tokenFile, 'utf8')).trim();

// 2. Send it to the attestation endpoint of the agent. LumoAuth checks the
//    signature of the cluster, the audience, the namespace and the service account.
let token;
try {
  token = await attestWorkload({ agentId, attestationToken: platformToken });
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
