// A small Admin API client for the seed and the scripts. No dependencies.
import { loadDotEnv } from '../receiver/src/config.mjs';

loadDotEnv();

export const url = (process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').trim().replace(/\/+$/, '');
export const org = (process.env.LUMOAUTH_ORG_ID || '').trim();
export const api = `${url}/orgs/${encodeURIComponent(org)}/api/v1`;
export const portal = (page) => `${url}/orgs/${org || '<org>'}/portal/${page}`;
const apiKey = (process.env.LUMOAUTH_API_KEY || '').trim();

export function requireAdminConfig() {
  const missing = [
    [org, 'LUMOAUTH_ORG_ID', 'The slug of your organization, as in its address: /orgs/<slug>/portal'],
    [apiKey, 'LUMOAUTH_API_KEY', `Create a key at ${portal('settings/api-keys')}. .env.example lists the scopes.`],
  ].filter(([value]) => !value);
  if (missing.length === 0) return;
  for (const [, name, help] of missing) console.error(`${name} has no value in .env.\n  ${help}`);
  process.exit(1);
}

/** Address of the receiver that LumoAuth can reach, or an empty string. */
export function publicUrl() {
  const value = (process.env.RECEIVER_PUBLIC_URL || '').trim().replace(/\/+$/, '');
  if (!value) return '';
  if (!value.startsWith('https://') || !URL.canParse(value)) {
    console.error('RECEIVER_PUBLIC_URL must be an https:// address.');
    process.exit(1);
  }
  return value;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Sends one Admin API request. Waits and repeats when LumoAuth answers 429. */
export async function call(method, route, body) {
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(`${api}${route}`, {
      method,
      headers: {
        'X-API-Key': apiKey,
        Accept: 'application/json',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (response.status === 429 && attempt < 5) {
      await sleep((Number(response.headers.get('retry-after')) || attempt) * 1000);
      continue;
    }
    const text = await response.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      // Not JSON: the status is enough for the error below.
    }
    if (!response.ok) {
      const error = new Error(`${method} ${route} answered ${response.status}: ${data?.message ?? data?.error ?? text.slice(0, 200)}`);
      error.status = response.status;
      throw error;
    }
    return data;
  }
}

/** Reads every page of a list. */
export async function list(route) {
  const items = [];
  for (let page = 1; ; page++) {
    const answer = await call('GET', `${route}${route.includes('?') ? '&' : '?'}page=${page}&limit=100`);
    items.push(...(Array.isArray(answer) ? answer : (answer?.data ?? [])));
    if (!answer?.pagination?.hasNextPage) return items;
  }
}

/** Finds a resource, or creates it. */
export async function ensure(route, matches, body) {
  const existing = (await list(route)).find(matches);
  if (existing) return { item: existing, created: false };
  const answer = await call('POST', route, body);
  return { item: answer?.data ?? answer, created: true };
}
