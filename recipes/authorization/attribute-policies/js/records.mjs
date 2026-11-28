// Set attributes on a person and on three records, then ask LumoAuth which
// records the person may read.
//
//   node authorization/attribute-policies/js/records.mjs
import { LumoAuthBackend } from '@lumoauth/backend';

// These calls take the access token of a signed-in person, not an API key.
const lumo = new LumoAuthBackend({
  baseUrl: process.env.LUMOAUTH_URL,
  orgId: process.env.LUMOAUTH_ORG_ID,
  secretKey: process.env.USER_ACCESS_TOKEN,
});

const department = process.env.DEPARTMENT ?? 'cardiology';

// The policies read stored values. An administrator sets them.
const me = await lumo.abac.getMyAttributes();
await lumo.abac.setUserAttribute(me.user_id, 'department', department);
await lumo.abac.setResourceAttribute('record', 'rec-1001', 'record_department', 'cardiology');
await lumo.abac.setResourceAttribute('record', 'rec-2001', 'record_department', 'oncology');
await lumo.abac.setResourceAttribute('record', 'rec-1002', 'record_department', 'cardiology');
await lumo.abac.setResourceAttribute('record', 'rec-1002', 'legal_hold', true);
console.log(`department of the caller: ${department}`);

const records = ['rec-1001', 'rec-2001', 'rec-1002'];

// The request names the resource and the action. The answer is about the caller.
for (const resourceId of records) {
  const decision = await lumo.abac.check({ resourceType: 'record', resourceId, action: 'read' });
  console.log(`read ${resourceId} -> ${decision.allowed ? 'allowed' : 'denied'} (${decision.reason})`);
}

// One request for the three records.
const bulk = await lumo.abac.checkBulk({
  checks: records.map((resourceId) => ({ resourceType: 'record', resourceId, action: 'read' })),
});
console.log(`bulk: ${bulk.results.map((r) => `${r.resourceId} ${r.allowed ? 'allowed' : 'denied'}`).join(', ')}`);
