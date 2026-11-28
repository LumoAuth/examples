// Registers an agent that proves its identity with the service account token
// of a Kubernetes pod. Run it again at any time, also to change the binding.
//
//   K8S_ISSUER=https://oidc.cluster.example.com node agents/kubernetes-and-cloud-workloads/setup.mjs
//
// The API key needs the scopes admin:agents:read and admin:agents:write.
import { call, ensure, printEnv } from '../../_lib/admin.mjs';

if (!process.env.K8S_ISSUER) {
  console.error('Set K8S_ISSUER to the OIDC issuer of your cluster, an https address.');
  process.exit(1);
}

// Only a pod that runs as this service account, in this namespace of this
// cluster, can act as the agent.
const binding = {
  workloadIdentityProvider: 'k8s',
  workloadIdentityConfig: {
    issuer: process.env.K8S_ISSUER,
    namespace: process.env.K8S_NAMESPACE ?? 'agents',
    service_account: process.env.K8S_SERVICE_ACCOUNT ?? 'order-sync',
  },
};

const found = await ensure('/admin/agents', (a) => a.name === 'Order sync agent', {
  name: 'Order sync agent',
  description: 'Copies new orders from the shop to the warehouse system.',
  identityType: 'workload',
  capabilities: ['orders:read', 'orders:sync'],
  ...binding,
});

// The update applies the binding to an agent that an earlier run registered.
const { data: agent } = await call('PATCH', `/admin/agents/${found.agentId}`, binding);

console.log(`Agent "${agent.name}" accepts the workload ${agent.workloadIdentity}.`);
console.log(`Put this audience in the manifest: ${agent.workloadIdentityConfig.audience}`);
printEnv({ AGENT_ID: agent.agentId });
