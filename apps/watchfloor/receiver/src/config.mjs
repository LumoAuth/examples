// Settings of the receiver, read from the environment and from ../.env.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Reads KEY=VALUE lines from .env. A variable of the shell wins over the file. */
export function loadDotEnv(file = path.join(APP_ROOT, '.env')) {
  if (!fs.existsSync(file)) return;
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = raw.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!match) continue;
    const [, name, value] = match;
    if (!process.env[name]) process.env[name] = value.replace(/^(["'])(.*)\1$/, '$2');
  }
}

const REQUIRED = [
  'LUMOAUTH_ORG_ID',
  'LUMOAUTH_CLIENT_ID',
  'LUMOAUTH_CLIENT_SECRET',
  'RECEIVER_API_KEY',
  'WATCHFLOOR_AGENT_ID',
  'SESSION_SECRET',
];
// Each of these turns on one way in. Without it, the route answers 503.
const OPTIONAL = [
  'LUMOAUTH_WEBHOOK_SECRET',
  'SSF_BEARER_TOKEN',
  'SIEM_BEARER_TOKEN',
  'SSF_INBOUND_STREAM_ID',
  'SSF_INBOUND_BEARER',
];

export function readConfig(env = process.env) {
  const get = (name, fallback = '') => (env[name] || fallback).trim();
  const trimUrl = (value) => value.replace(/\/+$/, '');
  const fromRoot = (file) => (path.isAbsolute(file) ? file : path.resolve(APP_ROOT, file));

  const port = Number(get('PORT', '3000'));
  const baseUrl = trimUrl(get('LUMOAUTH_URL', 'https://app.lumoauth.dev'));
  const orgId = get('LUMOAUTH_ORG_ID');
  const org = encodeURIComponent(orgId || '<org>');
  const localUrl = trimUrl(get('RECEIVER_URL', `http://localhost:${port}`));
  const publicUrl = trimUrl(get('RECEIVER_PUBLIC_URL'));

  return {
    port,
    baseUrl,
    orgId,
    issuer: `${baseUrl}/orgs/${org}/api/v1`,
    portal: `${baseUrl}/orgs/${org}/portal`,
    clientId: get('LUMOAUTH_CLIENT_ID'),
    clientSecret: get('LUMOAUTH_CLIENT_SECRET'),
    apiKey: get('RECEIVER_API_KEY'),
    agentId: get('WATCHFLOOR_AGENT_ID'),
    sessionSecret: get('SESSION_SECRET'),
    localUrl,
    publicUrl,
    // Pages of these two origins may change something in the console.
    origins: new Set([localUrl, publicUrl].filter(Boolean).map((url) => new URL(url).origin)),
    analystEmail: get('ANALYST_EMAIL', 'maya.chen@northwind-labs.example.com').toLowerCase(),
    webhookSecret: get('LUMOAUTH_WEBHOOK_SECRET'),
    allowUnsignedTunnel: get('ALLOW_UNSIGNED_TUNNEL') === '1',
    requireCompliantDevice: get('REQUIRE_COMPLIANT_DEVICE') === '1',
    ssfAudience: get('SSF_AUDIENCE', publicUrl),
    ssfBearer: get('SSF_BEARER_TOKEN'),
    inbound: {
      streamId: get('SSF_INBOUND_STREAM_ID'),
      bearer: get('SSF_INBOUND_BEARER'),
      issuer: trimUrl(get('SSF_INBOUND_ISSUER', publicUrl)),
      audience: trimUrl(get('SSF_INBOUND_AUDIENCE', `${baseUrl}/orgs/${org}`)),
    },
    keyPath: fromRoot(get('SSF_SIGNING_KEY_PATH', '.keys/ssf-transmitter.pem')),
    siemBearer: get('SIEM_BEARER_TOKEN'),
    collectorUrl: trimUrl(get('COLLECTOR_URL', 'http://localhost:4318')),
    collectorFile: fromRoot(get('COLLECTOR_EXPORT_FILE', 'collector/data/siem-events.jsonl')),
    missing: REQUIRED.filter((name) => !get(name)),
    optional: OPTIONAL.map((name) => ({ name, present: Boolean(get(name)) })),
  };
}
