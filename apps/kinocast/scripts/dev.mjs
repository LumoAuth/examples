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

const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const children = [];

function start(name, args) {
  const child = spawn(npmCmd, args, {
    cwd: ROOT_DIR,
    stdio: 'inherit',
    env: process.env,
  });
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
start('api', ['--prefix', 'api', 'run', 'dev']);
start('tv-app', ['--prefix', 'tv-app', 'run', 'dev']);
