// A small Admin API client for the setup scripts of the recipes.
// It needs Node.js 20 and no package. It reads the three values that every
// recipe uses:
//
//   LUMOAUTH_URL       https://app.lumoauth.dev  (or https://eu.app.lumoauth.dev)
//   LUMOAUTH_ORG_ID    your organization, for example acme-corp
//   LUMOAUTH_API_KEY   an API key (lmk_…) with the scopes that the setup names

export const url = (process.env.LUMOAUTH_URL ?? 'https://app.lumoauth.dev').replace(/\/+$/, '');
export const org = process.env.LUMOAUTH_ORG_ID;
const apiKey = process.env.LUMOAUTH_API_KEY;

if (!org || !apiKey) {
  console.error('Set LUMOAUTH_ORG_ID and LUMOAUTH_API_KEY first. See the README of this folder.');
  process.exit(1);
}

/** The base address of the organization's API. */
export const api = `${url}/orgs/${org}/api/v1`;

export class ApiError extends Error {
  constructor(method, path, status, body) {
    super(`${method} ${path} answered ${status}: ${typeof body === 'string' ? body : JSON.stringify(body)}`);
    this.status = status;
    this.body = body;
  }
}

/** One call to the API of the organization. Returns the parsed answer. */
export async function call(method, path, body) {
  const response = await fetch(api + path, {
    method,
    headers: { 'X-API-Key': apiKey, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let parsed = text;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {}
  if (!response.ok) throw new ApiError(method, path, response.status, parsed);
  return parsed;
}

/** Every item of a list endpoint, page by page. */
export async function list(path) {
  const items = [];
  for (let page = 1; ; page++) {
    const answer = await call('GET', `${path}${path.includes('?') ? '&' : '?'}page=${page}&limit=100`);
    items.push(...(answer.data ?? []));
    if (!answer.pagination?.hasNextPage) return items;
  }
}

/**
 * Returns the item of a list that matches, or creates it. Running a setup
 * script twice therefore changes nothing.
 */
export async function ensure(path, matches, create) {
  const found = (await list(path)).find(matches);
  if (found) return found;
  const created = await call('POST', path, create);
  return created.data ?? created;
}

/** Prints the values that the recipe reads, as lines that a shell can run. */
export function printEnv(values) {
  console.log('\n# Set these before you run the recipe:');
  for (const [name, value] of Object.entries(values)) console.log(`export ${name}=${JSON.stringify(String(value))}`);
}
