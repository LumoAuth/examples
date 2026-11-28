// Create a user, change the name, block the user, and find the user in the
// list again, with the generated client @lumoauth/api-client.
//
//   node accounts/users-with-the-admin-api/js/users.mjs
//
// The API key needs the scopes admin:users:read and admin:users:write.
import { AdminUsersApi, Configuration } from '@lumoauth/api-client';

const orgId = process.env.LUMOAUTH_ORG_ID;
const users = new AdminUsersApi(
  new Configuration({
    basePath: process.env.LUMOAUTH_URL ?? 'https://app.lumoauth.dev',
    apiKey: process.env.LUMOAUTH_API_KEY,
  }),
);

const email = 'lena.hoffmann@example.com';

// 1. Create the user. Without a password, the person signs in with another
//    method or sets a password through a reset link. createUser has no body
//    parameter, so the body goes in the request options of the client.
let user;
try {
  const created = await users.createUser(
    { orgId },
    { data: { email, name: 'Lena Hoffmann', givenName: 'Lena', familyName: 'Hoffmann' } },
  );
  user = created.data.data;
} catch (error) {
  // 409: a user with this address exists, from an earlier run.
  if (error.response?.status !== 409) throw error;
  const found = await users.listUsers({ orgId, search: email });
  user = found.data.data.find((u) => u.email === email);
}
console.log(`user: ${user.email} (${user.id})`);

// 2. Change the name. PATCH changes only the fields that you send.
const updated = await users.patchUser(
  { orgId, userId: user.id },
  { data: { name: 'Lena Hoffmann-Weber', familyName: 'Hoffmann-Weber' } },
);
console.log(`updated: ${updated.data.data.name}`);

// 3. Block the user. This ends the sessions of the user and revokes the
//    tokens that were issued to the user.
await users.blockUser({ orgId, userId: user.id });
console.log(`blocked: ${user.email}`);

// 4. List the blocked users whose email, name or username contains
//    "hoffmann", page by page. The search is case-sensitive.
const rows = [];
for (let page = 1; ; page++) {
  const { data } = await users.listUsers({ orgId, search: 'hoffmann', blocked: true, page, limit: 25 });
  rows.push(...data.data);
  if (!data.pagination.hasNextPage) break;
}
console.log(`blocked users matching "hoffmann": ${rows.length}`);
for (const row of rows) console.log(`  ${row.email}  ${row.name}`);
