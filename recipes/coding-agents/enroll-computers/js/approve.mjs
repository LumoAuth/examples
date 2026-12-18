// Approve the new computers that are in your inventory. Every other computer
// keeps waiting, and its records stay on it.
//
//   node coding-agents/enroll-computers/js/approve.mjs
const base = process.env.LUMOAUTH_URL ?? 'https://app.lumoauth.dev';
const tether = `${base}/orgs/${process.env.LUMOAUTH_ORG_ID}/api/v1/admin/tether`;
const inventory = new Set(process.env.INVENTORY.split(',').map((name) => name.trim()));

async function call(method, path) {
  const response = await fetch(tether + path, { method, headers: { 'X-API-Key': process.env.LUMOAUTH_API_KEY } });
  const answer = await response.json();
  // A key that is not valid gets error_description, every other refusal a message.
  if (!response.ok) throw new Error(`${method} ${path}: ${answer.message ?? answer.error_description}`);
  return answer;
}

// Read the whole list first: an approved computer leaves it, so the pages shift.
const waiting = [];
for (let page = 1; ; page++) {
  const { data, pagination } = await call('GET', `/devices?status=pending&limit=100&page=${page}`);
  waiting.push(...data);
  if (!pagination.hasNextPage) break;
}
console.log(`${waiting.length} waiting for approval`);

for (const device of waiting) {
  // A real inventory has the serial number too. Compare that one when you have it.
  if (!inventory.has(device.hostname)) {
    console.log(`${device.hostname} (${device.os}): not in the inventory, still waits`);
    continue;
  }
  const { data } = await call('POST', `/devices/${device.id}/approve`);
  const tools = data.tools.filter((t) => t.state === 'connected').map((t) => t.tool);
  console.log(`${data.hostname} (${data.os}): ${data.status}, connected tools: ${tools.join(', ') || 'none'}`);
}
