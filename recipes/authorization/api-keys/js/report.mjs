// Call the Admin API with a key that has one scope, and read the refusal for
// a call outside that scope.
//
//   node authorization/api-keys/js/report.mjs
const admin = `${process.env.LUMOAUTH_URL}/orgs/${process.env.LUMOAUTH_ORG_ID}/api/v1/admin`;

async function get(what, path) {
  // The key goes in the header X-API-Key, alone: no access token with it.
  const response = await fetch(admin + path, { headers: { 'X-API-Key': process.env.REPORT_API_KEY } });
  const body = await response.json();
  if (response.status === 200) {
    console.log(`${what} -> ok`);
  } else if (response.status === 403 && body.details?.required_scopes) {
    // A refusal for a missing scope names the scope.
    console.log(`${what} -> refused, missing scope: ${body.details.required_scopes.join(', ')}`);
  } else if (response.status === 401) {
    console.log(`${what} -> refused, the key is not valid`);
  } else {
    throw new Error(`${what} answered ${response.status}: ${JSON.stringify(body)}`);
  }
}

// The key has the scope admin:users:read.
await get('list users', '/users?limit=1');
// Roles need admin:roles:read, which the key does not have.
await get('list roles', '/roles?limit=1');
