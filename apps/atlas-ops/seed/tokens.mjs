#!/usr/bin/env node
// Writes service account tokens of your cluster to .workload/, where Docker Compose
// mounts them. In the cluster, Kubernetes does this for each pod.
//
//   npm run tokens            writes the tokens once. Each is valid for 10 minutes.
//   npm run tokens -- --watch writes new ones every 8 minutes

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { api, loadDotEnv } from './admin.mjs';

loadDotEnv();

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const namespace = process.env.K8S_NAMESPACE || 'atlas-ops';
const workloads = [
  { dir: 'deploy', agentId: process.env.DEPLOY_AGENT_ID, account: process.env.K8S_DEPLOY_SERVICE_ACCOUNT || 'atlas-deploy' },
];
if (process.env.TRIAGE_WORKLOAD_PROVIDER !== 'github') {
  workloads.push({ dir: 'triage', agentId: process.env.TRIAGE_AGENT_ID, account: process.env.K8S_TRIAGE_SERVICE_ACCOUNT || 'atlas-triage' });
}
if (workloads.some((w) => !w.agentId)) {
  console.error('Set the agent IDs in .env. `npm run seed` prints them.');
  process.exit(1);
}

const kubectl = (args, input) =>
  execFileSync('kubectl', args, { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'inherit'] }).trim();

const apply = (object) => kubectl(['apply', '-f', '-'], JSON.stringify(object));
apply({ apiVersion: 'v1', kind: 'Namespace', metadata: { name: namespace } });
for (const { account } of workloads) {
  apply({ apiVersion: 'v1', kind: 'ServiceAccount', metadata: { name: account, namespace } });
}

function write() {
  for (const { dir, agentId, account } of workloads) {
    const audience = `${api}/agents/${agentId}`;
    const token = kubectl(['create', 'token', account, '--namespace', namespace, '--audience', audience, '--duration', '10m']);
    const folder = path.join(root, '.workload', dir);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'token.new'), token, { mode: 0o644 });
    // Rename, so that an agent never reads half a token.
    fs.renameSync(path.join(folder, 'token.new'), path.join(folder, 'token'));
    console.log(`${new Date().toISOString()} wrote .workload/${dir}/token for ${namespace}/${account}`);
  }
}

write();
if (process.argv.includes('--watch')) setInterval(write, 8 * 60_000);
