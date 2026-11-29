// Starts all three Research Crew parts locally with .env loaded:
//   1. Go Document Service (http://localhost:8080)
//   2. Python CrewAI HTTP service (http://localhost:8090)
//   3. React Vite Chain Viewer (http://localhost:5173)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnvFile } from '../seed/admin.mjs';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
loadEnvFile(path.join(ROOT_DIR, '.env'));

const children = [];

function start(name, command, args, cwd, extraEnv = {}) {
  const proc = spawn(command, args, {
    cwd: path.join(ROOT_DIR, cwd),
    env: { ...process.env, ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(proc);

  const prefix = `[${name}] `;
  proc.stdout.on('data', (chunk) => {
    for (const line of String(chunk).split('\n')) {
      if (line.length > 0) process.stdout.write(`${prefix}${line}\n`);
    }
  });
  proc.stderr.on('data', (chunk) => {
    for (const line of String(chunk).split('\n')) {
      if (line.length > 0) process.stderr.write(`${prefix}${line}\n`);
    }
  });
  proc.on('exit', (code) => {
    if (code !== null && code !== 0) {
      console.error(`${prefix}exited with status ${code}`);
    }
  });
  return proc;
}

const venvPython = path.join(ROOT_DIR, 'crew', '.venv', 'bin', 'python');
const pythonBin = fs.existsSync(venvPython) ? venvPython : 'python3';

console.log('Starting Research Crew parts...');
console.log(`  Document Service -> http://localhost:${process.env.DOCUMENT_SERVICE_PORT || 8080}`);
console.log(`  Crew API         -> http://localhost:${process.env.CREW_API_PORT || 8090}`);
console.log(`  Chain Viewer     -> http://localhost:${process.env.WEB_PORT || 5173}\n`);

start('document-service', 'go', ['run', '.'], 'document-service', {
  PORT: process.env.DOCUMENT_SERVICE_PORT || '8080',
});
start('crew', pythonBin, ['crew.py', '--serve'], 'crew');
start('web', 'npm', ['run', 'dev'], 'web');

function shutdown() {
  for (const child of children) {
    if (!child.killed) child.kill('SIGTERM');
  }
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
