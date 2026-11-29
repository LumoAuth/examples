#!/usr/bin/env node
/**
 * Starts Northgrid locally from one command (`npm run dev`):
 *   - Northgrid ERP (SAML 2.0 SP + Outbound SCIM 2.0 receiver) on ERP_PORT (default 4100)
 *   - Northgrid Wiki (Next.js OIDC app) on WIKI_PORT (default 3000)
 *
 * Start the OpenLDAP directory container separately when testing LDAP:
 *   docker compose up -d directory
 */

import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnvFile } from '../seed/admin.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

loadEnvFile(path.join(rootDir, '.env'));

const wikiPort = process.env.WIKI_PORT || '3000';
const erpPort = process.env.ERP_PORT || '4100';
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

console.log('Starting Northgrid:');
console.log(`  ERP (SAML 2.0 SP + SCIM):  http://localhost:${erpPort}`);
console.log(`  Wiki (Next.js OIDC):       http://localhost:${wikiPort}`);
console.log('  Tip: run `docker compose up -d directory` to start the OpenLDAP directory on ports 389 / 636.\n');

start('erp-sp', npmBin, ['run', 'dev'], path.join(rootDir, 'erp-sp'), {
  PORT: erpPort,
  WIKI_URL: process.env.WIKI_URL || `http://localhost:${wikiPort}`,
  ERP_SP_URL: process.env.ERP_SP_URL || `http://localhost:${erpPort}`,
});

start('wiki', npmBin, ['run', 'dev', '--', '--port', wikiPort], path.join(rootDir, 'wiki'), {
  ERP_SP_URL: process.env.ERP_SP_URL || `http://localhost:${erpPort}`,
  ERP_PUBLIC_BROWSER_URL: process.env.ERP_PUBLIC_URL || process.env.ERP_SP_URL || `http://localhost:${erpPort}`,
});

function shutdown() {
  for (const child of children) {
    if (!child.killed) child.kill('SIGTERM');
  }
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
