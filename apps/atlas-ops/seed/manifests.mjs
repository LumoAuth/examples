#!/usr/bin/env node
// Prints the Kubernetes manifests with the values of .env.
//
//   npm run --silent manifests | kubectl apply -f -
//   npm run --silent manifests -- triage-job | kubectl create -f -

import fs from 'node:fs';
import { api, loadDotEnv, requireAdminConfig, url } from './admin.mjs';

loadDotEnv();
requireAdminConfig(['TRIAGE_AGENT_ID', 'DEPLOY_AGENT_ID', 'CONSOLE_CLIENT_ID']);

const file = process.argv[2] === 'triage-job' ? 'triage-job.yaml' : 'atlas-ops.yaml';
const values = {
  K8S_NAMESPACE: 'atlas-ops',
  K8S_DEPLOY_SERVICE_ACCOUNT: 'atlas-deploy',
  K8S_TRIAGE_SERVICE_ACCOUNT: 'atlas-triage',
  IMAGE_PREFIX: 'atlas-ops',
  SSF_BEARER_TOKEN: '',
  DEPLOY_AGENT_PUBLIC_URL: '',
  GOOGLE_API_KEY: '',
  GOOGLE_MODEL: 'gemini-3.8-flash',
  OPENAI_API_KEY: '',
  OPENAI_BASE_URL: '',
  OPENAI_MODEL: '',
  REMEDIATION_RESOURCE_URI: 'https://remediation.northwind-labs.example.com',
  DEPLOY_AGENT_RESOURCE_URI: 'https://deploy-agent.northwind-labs.example.com',
  ONCALL_ENGINEER_EMAIL: 'marcus.okafor@northwind-labs.example.com',
  ...Object.fromEntries(Object.entries(process.env).filter(([, value]) => value.trim() !== '')),
  LUMOAUTH_URL: url,
  LUMOAUTH_API: api,
};

const template = fs.readFileSync(new URL(`../k8s/${file}`, import.meta.url), 'utf8');
process.stdout.write(
  template.replace(/\$\{([A-Z0-9_]+)\}/g, (_, name) => {
    if (values[name] === undefined) throw new Error(`${name} is not set in .env`);
    if (/["\\\n]/.test(values[name])) throw new Error(`${name} contains a character that YAML would need to escape`);
    return values[name];
  }),
);
