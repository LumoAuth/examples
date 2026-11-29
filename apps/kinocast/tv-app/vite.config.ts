import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Reads public (non-secret) settings from the shared root `../.env` without
 * overriding environment variables passed by the shell or Docker Compose.
 */
function readRootEnv(): Record<string, string> {
  const envPath = path.resolve(__dirname, '..', '.env');
  const out: Record<string, string> = {};
  if (!fs.existsSync(envPath)) return out;
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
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
    out[key] = value;
  }
  return out;
}

const fileEnv = readRootEnv();
const env = (key: string, fallback = ''): string =>
  (process.env[key] && process.env[key]!.trim()) || fileEnv[key] || fallback;

// Expose ONLY public configuration to the TV app bundle.
// LUMOAUTH_API_KEY stays strictly on the Express streaming API server.
export default defineConfig({
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    port: Number(env('TV_APP_PORT', '5174')),
  },
  define: {
    'import.meta.env.LUMOAUTH_URL': JSON.stringify(env('LUMOAUTH_URL', 'https://app.lumoauth.dev')),
    'import.meta.env.LUMOAUTH_ORG_ID': JSON.stringify(env('LUMOAUTH_ORG_ID', '')),
    'import.meta.env.LUMOAUTH_CLIENT_ID': JSON.stringify(env('LUMOAUTH_CLIENT_ID', '')),
    'import.meta.env.API_URL': JSON.stringify(env('API_URL', 'http://localhost:4100')),
    'import.meta.env.HOUSEHOLD_ID': JSON.stringify(env('HOUSEHOLD_ID', 'northwind-home')),
  },
});
