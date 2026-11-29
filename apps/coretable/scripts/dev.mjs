#!/usr/bin/env node
/**
 * Starts Coretable locally from one command (`npm run dev`):
 *   - Express B2B API & webhook receiver on API_PORT (default 4000)
 *   - Next.js B2B web workspace on WEB_PORT (default 3000)
 *
 * Start the sample SAML IdP in Docker when testing Acme SAML SSO:
 *   docker compose up -d saml-idp
 */

import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnvFile } from '../seed/admin.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

loadEnvFile(path.join(rootDir, '.env'));

const webPort = process.env.WEB_PORT || '3000';
const apiPort = process.env.API_PORT || '4000';
const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';

const children = [];

function start(name, command, args, cwd, extraEnv = {}) {
  const child = spawn(command, args, {
    cwd,
    env: { ...process.env, ...extraEnv },
    stdio: 'inherit',
  });
  child.on('error', (err) => {
    console.error(`[${name}] failed to start (${command}): ${err.message}`);
  });
  child.on('exit', (code) => {
    if (code && code !== 0) {
      console.error(`[${name}] exited with code ${code}`);
    }
  });
  children.push(child);
  return child;
}

console.log('Starting Coretable:');
console.log(`  API (Express):  http://localhost:${apiPort}`);
console.log(`  Web (Next.js):  http://localhost:${webPort}`);
console.log('  Tip: run `docker compose up -d saml-idp` to start Acme\'s sample SAML IdP on http://localhost:8080.\n');

start('api', npmBin, ['run', 'dev'], path.join(rootDir, 'api'), { PORT: apiPort });
start('web', npmBin, ['run', 'dev', '--', '--port', webPort], path.join(rootDir, 'web'), {
  CORETABLE_API_URL: process.env.CORETABLE_API_URL || `http://localhost:${apiPort}`,
});

function shutdown() {
  for (const child of children) {
    if (!child.killed) child.kill('SIGTERM');
  }
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
