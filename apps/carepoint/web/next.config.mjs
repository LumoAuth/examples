import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Load root ../.env into Next.js during local development so one .env file
// configures both the FastAPI Records API and the Next.js portal.
const rootEnv = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '.env');
if (fs.existsSync(rootEnv)) {
  for (const line of fs.readFileSync(rootEnv, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Keep the authorization codes of the sign-in out of the development log.
  logging: { incomingRequests: { ignore: [/^\/api\/auth\//] } },
  // `next dev` writes no AGENTS.md into this folder.
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default nextConfig;
