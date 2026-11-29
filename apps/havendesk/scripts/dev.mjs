#!/usr/bin/env node
/**
 * Local development runner for Havendesk.
 * Starts the two FastMCP servers, the LangGraph Haven agent service, and the
 * Next.js dashboard from a single terminal, sharing the root `.env` file.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { APP_ROOT, loadDotEnv } from '../seed/admin.mjs';

loadDotEnv();

function pythonBin(dir) {
  const venvPy = resolve(APP_ROOT, dir, '.venv', 'bin', 'python');
  return existsSync(venvPy) ? venvPy : 'python3';
}

const services = [
  {
    name: 'mcp-ticketing',
    color: '\x1b[36m',
    cwd: resolve(APP_ROOT, 'mcp-ticketing'),
    cmd: pythonBin('mcp-ticketing'),
    args: ['server.py'],
    env: {
      PORT: '8001',
      LUMOAUTH_MCP_SERVER_ID: process.env.TICKETING_MCP_SERVER_ID || '',
      LUMOAUTH_MCP_CLIENT_ID: process.env.TICKETING_MCP_CLIENT_ID || '',
      LUMOAUTH_MCP_CLIENT_SECRET: process.env.TICKETING_MCP_CLIENT_SECRET || '',
    },
  },
  {
    name: 'mcp-billing',
    color: '\x1b[35m',
    cwd: resolve(APP_ROOT, 'mcp-billing'),
    cmd: pythonBin('mcp-billing'),
    args: ['server.py'],
    env: {
      PORT: '8002',
      LUMOAUTH_MCP_SERVER_ID: process.env.BILLING_MCP_SERVER_ID || '',
      LUMOAUTH_MCP_CLIENT_ID: process.env.BILLING_MCP_CLIENT_ID || '',
      LUMOAUTH_MCP_CLIENT_SECRET: process.env.BILLING_MCP_CLIENT_SECRET || '',
    },
  },
  {
    name: 'haven-agent',
    color: '\x1b[33m',
    cwd: resolve(APP_ROOT, 'agent'),
    cmd: pythonBin('agent'),
    args: ['server.py'],
    env: {
      PORT: '8003',
    },
  },
  {
    name: 'web',
    color: '\x1b[32m',
    cwd: resolve(APP_ROOT, 'web'),
    cmd: 'npm',
    args: ['run', 'dev'],
    env: {
      PORT: '3000',
    },
  },
];

const reset = '\x1b[0m';
const children = [];

function prefixStream(stream, label, color) {
  let buffer = '';
  stream.on('data', (chunk) => {
    buffer += chunk.toString();
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      console.log(`${color}[${label}]${reset} ${line}`);
    }
  });
}

for (const svc of services) {
  const child = spawn(svc.cmd, svc.args, {
    cwd: svc.cwd,
    env: { ...process.env, ...svc.env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  prefixStream(child.stdout, svc.name, svc.color);
  prefixStream(child.stderr, svc.name, svc.color);
  child.on('exit', (code) => {
    if (code !== null && code !== 0) {
      console.error(`${svc.color}[${svc.name}]${reset} exited with code ${code}`);
    }
  });
  children.push(child);
}

function shutdown() {
  for (const child of children) {
    if (!child.killed) child.kill('SIGTERM');
  }
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
