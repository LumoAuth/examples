#!/usr/bin/env node
/**
 * Local development runner for Concierge.
 * Starts the sample Calendar & Travel OAuth/API services, the Travel MCP server,
 * the Concierge OpenAI Agents SDK runner, and the mobile-first Next.js app from
 * one terminal, sharing the root `.env` file.
 */
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { APP_ROOT, loadDotEnv } from '../seed/admin.mjs';

loadDotEnv();

const services = [
  {
    name: 'mock-services',
    color: '\x1b[34m',
    cwd: resolve(APP_ROOT, 'mock-services'),
    cmd: 'node',
    args: ['server.mjs'],
    env: {
      CALENDAR_PORT: '4103',
      TRAVEL_PORT: '4104',
    },
  },
  {
    name: 'mcp-travel',
    color: '\x1b[36m',
    cwd: resolve(APP_ROOT, 'mcp-travel'),
    cmd: 'npm',
    args: ['run', 'dev'],
    env: {
      PORT: '4102',
      LUMOAUTH_MCP_SERVER_ID: process.env.TRAVEL_MCP_SERVER_ID || '',
      LUMOAUTH_MCP_CLIENT_ID: process.env.TRAVEL_MCP_CLIENT_ID || '',
      LUMOAUTH_MCP_CLIENT_SECRET: process.env.TRAVEL_MCP_CLIENT_SECRET || '',
    },
  },
  {
    name: 'agent',
    color: '\x1b[33m',
    cwd: resolve(APP_ROOT, 'agent'),
    cmd: 'npm',
    args: ['run', 'dev'],
    env: {
      PORT: '4101',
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
