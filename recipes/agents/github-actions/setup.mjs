// Registers an agent that proves its identity with the token of a GitHub
// Actions job. The agent is bound to one repository and one branch. Run it
// again at any time, also to change the repository.
//
//   GITHUB_REPO=acme/release-notes node agents/github-actions/setup.mjs
//
// The API key needs the scopes admin:agents:read and admin:agents:write.
import { call, ensure, printEnv } from '../../_lib/admin.mjs';

// Only a job of this repository, on this branch, can act as the agent.
const binding = {
  workloadIdentityProvider: 'github',
  workloadIdentityConfig: {
    repository: process.env.GITHUB_REPO ?? 'acme/release-notes',
    ref: process.env.GITHUB_BRANCH_REF ?? 'refs/heads/main',
  },
};

const found = await ensure('/admin/agents', (a) => a.name === 'Release notes agent', {
  name: 'Release notes agent',
  description: 'Reads merged pull requests and writes the release notes.',
  identityType: 'workload',
  capabilities: ['pull-requests:read', 'release-notes:write'],
  ...binding,
});

// The update applies the binding to an agent that an earlier run registered.
const { data: agent } = await call('PATCH', `/admin/agents/${found.agentId}`, binding);

console.log(`Agent "${agent.name}" accepts the workload ${agent.workloadIdentity}.`);
console.log(`GitHub must issue the token for this audience: ${agent.workloadIdentityConfig.audience}`);
printEnv({ AGENT_ID: agent.agentId });
