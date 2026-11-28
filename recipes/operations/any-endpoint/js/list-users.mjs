// List users page by page with the generated client, which the SDK sets up
// with your credentials. The hand-written SDK has no call for this list.
//
//   node operations/any-endpoint/js/list-users.mjs
//
// lumo.api needs the package @lumoauth/api-client next to @lumoauth/backend.
import { LumoAuthBackend } from '@lumoauth/backend';

const lumo = new LumoAuthBackend({
  baseUrl: process.env.LUMOAUTH_URL,
  orgId: process.env.LUMOAUTH_ORG_ID,
  secretKey: process.env.LUMOAUTH_API_KEY,
});

// One class for each group of endpoints, with the base URL and the API key
// already set.
const { AdminUsersApi, ListUsersSortBy, ListUsersSortDir } = lumo.api.module;
const users = lumo.api.create(AdminUsersApi);

const search = process.env.SEARCH ?? '@contractors.example.com';
let total = 0;
for (let page = 1; ; page++) {
  // In TypeScript the parameters have the type AdminUsersApiListUsersRequest,
  // and the answer has the type ListUsersResponse. The answer is an axios
  // response: the JSON is in its data field.
  const { data: answer } = await users.listUsers({
    orgId: process.env.LUMOAUTH_ORG_ID,
    search,
    sortBy: ListUsersSortBy.EMAIL,
    sortDir: ListUsersSortDir.ASC,
    page,
    limit: 2,
  });
  console.log(`page ${page} of ${answer.pagination.totalPages}`);
  for (const user of answer.data) console.log(`  ${user.email} (${user.name})`);
  total += answer.data.length;
  if (!answer.pagination.hasNextPage) break;
}

console.log(`${total} users`);
