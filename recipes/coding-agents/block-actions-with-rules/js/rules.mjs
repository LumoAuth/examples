// Put the rules of rules.json at the top of the list of your organization.
// Rules that other people made stay in the list, below them.
//
//   node coding-agents/block-actions-with-rules/js/rules.mjs
import { readFile } from 'node:fs/promises';

const base = process.env.LUMOAUTH_URL ?? 'https://app.lumoauth.dev';
const endpoint = `${base}/orgs/${process.env.LUMOAUTH_ORG_ID}/api/v1/admin/tether/rules`;
const headers = { 'X-API-Key': process.env.LUMOAUTH_API_KEY, 'Content-Type': 'application/json' };
const wanted = JSON.parse(await readFile(new URL('../rules.json', import.meta.url), 'utf8'));

for (let attempt = 1; ; attempt++) {
  // 1. Read the list. A rule that is not in the request is deleted, so the
  //    program always starts from the list that is stored.
  const read = await fetch(endpoint, { headers });
  const stored = await read.json();
  // A key that is not valid gets error_description, every other refusal a message.
  if (!read.ok) throw new Error(stored.message ?? stored.error_description);
  const { version, list } = stored.data;

  // 2. Keep the ID of a rule that is there already. The audit log refers to it.
  const ours = wanted.map((rule) => ({ ...rule, id: list.find((r) => r.name === rule.name)?.id }));
  const others = list.filter((r) => !wanted.some((rule) => rule.name === r.name));

  // 3. Send the version that you read. When somebody changed the rules in the
  //    meantime, LumoAuth answers 409 and stores nothing.
  const write = await fetch(endpoint, { method: 'PUT', headers, body: JSON.stringify({ version, list: [...ours, ...others] }) });
  const answer = await write.json();
  if (write.status === 409 && attempt < 5) continue;
  if (!write.ok) throw new Error(answer.message ?? answer.error_description);

  console.log(`rules: ${answer.data.list.length}`);
  for (const rule of answer.data.list) console.log(`  ${rule.effect}: ${rule.name}`);
  break;
}
