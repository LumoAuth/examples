#!/usr/bin/env node
/**
 * Starts both parts of Deskmate locally from one command (`npm run dev`):
 *   - Wiki API (FastAPI on WIKI_PORT, default 8001)
 *   - Assistant (Next.js on ASSISTANT_PORT, default 3000)
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnvFile } from '../seed/admin.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

loadEnvFile(path.join(rootDir, '.env'));

const assistantPort = process.env.ASSISTANT_PORT || '3000';
const wikiPort = process.env.WIKI_PORT || '8001';

// Prefer a virtualenv inside wiki-api/.venv if the developer created one.
const venvUvicorn = path.join(rootDir, 'wiki-api', '.venv', 'bin', 'uvicorn');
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

console.log(`Starting Deskmate:`);
console.log(`  Wiki API  (Org B): http://localhost:${wikiPort}`);
console.log(`  Assistant (Org A): http://localhost:${assistantPort}\n`);

start(
  'wiki-api',
  uvicornBin,
  ['main:app', '--reload', '--port', wikiPort],
  path.join(rootDir, 'wiki-api'),
);

start(
  'assistant',
  process.platform === 'win32' ? 'npm.cmd' : 'npm',
  ['run', 'dev', '--', '--port', assistantPort],
  path.join(rootDir, 'assistant'),
);

function shutdown() {
  for (const child of children) {
    if (!child.killed) child.kill('SIGTERM');
  }
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
