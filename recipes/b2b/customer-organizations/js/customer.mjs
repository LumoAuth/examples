// Create a customer organization, make the person who signed up its owner,
// and invite a colleague as administrator.
//
//   node b2b/customer-organizations/js/customer.mjs
//
// The SDK packages have no call for customer organizations with a request
// body, so this file calls the Admin API with fetch.
const { LUMOAUTH_URL, LUMOAUTH_ORG_ID, LUMOAUTH_API_KEY, SIGNUP_USER_ID } = process.env;
const slug = process.env.CUSTOMER_SLUG ?? 'northwind-labs';
const colleague = process.env.COLLEAGUE_EMAIL ?? 'maya.chen@northwind.example.com';
const organizations = `${LUMOAUTH_URL}/orgs/${LUMOAUTH_ORG_ID}/api/v1/admin/organizations`;

// `allow` names a status that is fine besides 2xx.
async function api(method, path, body, allow) {
  const response = await fetch(organizations + path, {
    method,
    headers: { 'X-API-Key': LUMOAUTH_API_KEY, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const answer = await response.json();
  if (!response.ok && response.status !== allow) throw new Error(`${method} ${path}: ${JSON.stringify(answer)}`);
  return answer;
}

// A second run answers 409, because the slug is taken. The next call reads the
// organization in both cases. The slug works in place of the ID in every path.
await api('POST', '', { name: 'Northwind Labs', slug }, 409);
const organization = (await api('GET', `/${slug}`)).data;
console.log(`organization: ${organization.slug} (${organization.id})`);

// Every customer organization starts with the roles owner, admin and member.
const roles = (await api('GET', `/${slug}/roles`)).data;
const roleId = (roleSlug) => roles.find((role) => role.slug === roleSlug).id;

// The person who signed up has an account already, so no invitation is needed.
// A second run answers 409, because the person is a member.
await api('POST', `/${slug}/members`, { userId: SIGNUP_USER_ID, roleId: roleId('owner') }, 409);

// The colleague gets an email with a link that works for 7 days. A second run
// sends no second email: LumoAuth limits how often one address is invited.
const pending = (await api('GET', `/${slug}/invitations?status=pending`)).data;
if (!pending.some((invitation) => invitation.email === colleague)) {
  await api('POST', `/${slug}/invitations`, { email: colleague, roleId: roleId('admin') });
}

for (const member of (await api('GET', `/${slug}/members`)).data) {
  console.log(`member: ${member.user.email} as ${member.role.slug}`);
}
for (const invitation of (await api('GET', `/${slug}/invitations?status=pending`)).data) {
  console.log(`invited: ${invitation.email} as ${invitation.role.slug}`);
}
console.log(`portal: ${LUMOAUTH_URL}/b2b/${LUMOAUTH_ORG_ID}/${slug}/`);
