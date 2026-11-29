import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Load the single root ../.env file so both `api/` and `web/` share one settings file.
const rootEnvPath = resolve(import.meta.dirname, '..', '.env');
if (existsSync(rootEnvPath)) {
  for (const rawLine of readFileSync(rootEnvPath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    if (!key || (process.env[key] !== undefined && process.env[key] !== '')) continue;
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

// Mirror shared LumoAuth public settings into NEXT_PUBLIC_* if only the base names were set.
if (!process.env.NEXT_PUBLIC_LUMOAUTH_DOMAIN && process.env.LUMOAUTH_URL) {
  process.env.NEXT_PUBLIC_LUMOAUTH_DOMAIN = process.env.LUMOAUTH_URL;
}
if (!process.env.NEXT_PUBLIC_LUMOAUTH_ORG_ID && process.env.LUMOAUTH_ORG_ID) {
  process.env.NEXT_PUBLIC_LUMOAUTH_ORG_ID = process.env.LUMOAUTH_ORG_ID;
}
if (!process.env.NEXT_PUBLIC_LUMOAUTH_CLIENT_ID && process.env.LUMOAUTH_CLIENT_ID) {
  process.env.NEXT_PUBLIC_LUMOAUTH_CLIENT_ID = process.env.LUMOAUTH_CLIENT_ID;
}

/** @type {import('next').NextConfig} */
export default {
  turbopack: { root: import.meta.dirname },
};
