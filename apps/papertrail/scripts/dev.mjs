#!/usr/bin/env node
/**
 * Starts both parts of Papertrail locally from one command (`npm run dev`):
 *   - Documents API (FastAPI on API_PORT, default 8000)
 *   - Web App (React + Vite on WEB_PORT, default 5173)
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnvFile } from '../seed/admin.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

loadEnvFile(path.join(rootDir, '.env'));

const apiPort = process.env.API_PORT || '8000';
const webPort = process.env.WEB_PORT || '5173';

const venvUvicorn = path.join(rootDir, 'api', '.venv', 'bin', 'uvicorn');
const uvicornBin = fs.existsSync(venvUvicorn) ? venvUvicorn : 'uvicorn';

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

console.log('Starting Papertrail:');
console.log(`  Documents API (FastAPI): http://localhost:${apiPort}`);
console.log(`  Web App (React + Vite):  http://localhost:${webPort}\n`);

start(
  'api',
  uvicornBin,
  ['main:app', '--reload', '--port', apiPort],
  path.join(rootDir, 'api'),
);

start(
  'web',
  process.platform === 'win32' ? 'npm.cmd' : 'npm',
  ['run', 'dev', '--', '--port', webPort],
  path.join(rootDir, 'web'),
);

function shutdown() {
  for (const child of children) {
    if (!child.killed) child.kill('SIGTERM');
  }
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
