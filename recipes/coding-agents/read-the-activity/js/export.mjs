// Read what the coding agents did: first the actions that a rule blocked,
// then every event of the last days, for another system.
//
//   node coding-agents/read-the-activity/js/export.mjs
import { appendFile, readFile } from 'node:fs/promises';

const base = process.env.LUMOAUTH_URL ?? 'https://app.lumoauth.dev';
const endpoint = `${base}/orgs/${process.env.LUMOAUTH_ORG_ID}/api/v1/admin/tether/events`;
const file = process.env.EXPORT_FILE ?? 'coding-agent-events.ndjson';
const days = Number(process.env.DAYS ?? 7);
const from = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

// Every event that matches the filter, newest first, page by page.
async function* events(filter) {
  let cursor = null;
  do {
    const query = new URLSearchParams({ ...filter, limit: '100', ...(cursor ? { cursor } : {}) });
    const response = await fetch(`${endpoint}?${query}`, { headers: { 'X-API-Key': process.env.LUMOAUTH_API_KEY } });
    const answer = await response.json();
    // A key that is not valid gets error_description, every other refusal a message.
    if (!response.ok) throw new Error(answer.message ?? answer.error_description);
    yield* answer.data;
    cursor = answer.next_cursor;
  } while (cursor);
}

// 1. Filter: the actions that a rule stopped.
console.log(`blocked since ${from}:`);
for await (const event of events({ from, outcome: 'blocked' })) {
  // Without a sign-in on that account, LumoAuth knows only the name of the account.
  const who = event.person.proven ? event.person.email : `${event.person.os_user} (not proven)`;
  console.log(`  ${event.hostname}, ${who}: ${event.summary}, rule "${event.rule.name}"`);
}

// 2. Export: one JSON object for each line. A computer that was offline sends
//    its older events later, so each run reads all the days again and keeps
//    the events that the file does not have. The ID of an event never changes.
const lines = (await readFile(file, 'utf8').catch(() => '')).split('\n').filter(Boolean);
const known = new Set(lines.map((line) => JSON.parse(line).id));
const fresh = [];
let read = 0;
for await (const event of events({ from })) {
  read++;
  if (!known.has(event.id)) fresh.push(event);
}
fresh.reverse(); // oldest first, as a log is written
if (fresh.length) await appendFile(file, fresh.map((event) => `${JSON.stringify(event)}\n`).join(''));
console.log(`read ${read} events, ${fresh.length} new in ${file}`);
