#!/usr/bin/env node
/**
 * Starts the Kinocast Express streaming API and React + Vite 10-foot TV app
 * together, forwarding signals cleanly.
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT_DIR, loadEnvFile } from '../seed/admin.mjs';

loadEnvFile();

const apiDir = path.join(ROOT_DIR, 'api');
const tvDir = path.join(ROOT_DIR, 'tv-app');

if (!fs.existsSync(path.join(apiDir, 'node_modules')) || !fs.existsSync(path.join(tvDir, 'node_modules'))) {
  console.error('Dependencies are not installed yet. Run `npm run install:all` first.');
  process.exit(1);
}

const children = [];

// Started with node itself, not through npm: npm does not pass SIGTERM on, and the
// services would keep their ports after this script ends.
function start(name, cwd, args) {
  const child = spawn(process.execPath, args, { cwd, stdio: 'inherit', env: process.env });
  child.on('exit', (code, signal) => {
    if (code !== 0 && signal !== 'SIGINT' && signal !== 'SIGTERM') {
      console.error(`[${name}] exited with code ${code ?? signal}`);
    }
    shutdown(code ?? 0);
  });
  children.push(child);
}

let shuttingDown = false;
function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    if (!child.killed) child.kill('SIGTERM');
  }
  process.exit(exitCode);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

console.log('Starting Kinocast streaming API and 10-foot TV app...\n');
start('api', apiDir, ['--watch', 'src/server.mjs']);
start('tv-app', tvDir, ['node_modules/vite/bin/vite.js']);
