// Does what a coding agent does with the LumoAuth MCP server: it registers,
// signs you in, and calls tools. Use it to check a connection without an agent.
//
//   node mcp-clients/manage-lumoauth-from-an-agent/js/check.mjs
//
// The program prints an address. Open it in a browser, choose your
// organization, sign in, and give Applications the access "Read and change".
import { connect } from './connect.mjs';

// 1. Sign in. The program asks for read access, and for changes to applications.
const client = await connect('Organization check script');
const call = async (name, args = {}) => (await client.callTool({ name, arguments: args })).structuredContent;

// 2. whoami names the organization and the person. Check them before a change.
const me = await call('whoami');
console.log(`organization: ${me.organization.name} (${me.organization.address}), as ${me.user?.email}`);
console.log(`tools: ${(await client.listTools()).tools.length}`);

// 3. Find the application, or create it, and print the setting for the .env file.
const name = 'Northwind storefront';
const found = await call('list_applications', { search: name });
let app = (found.data ?? found.items ?? []).find((a) => a.name === name);
if (!app) {
  app = await call('create_application', {
    name,
    redirectUris: ['http://localhost:3000/auth/callback'],
    isConfidential: false,
  });
  app = app.data ?? app;
}
console.log(`application: ${app.name}`);
console.log(`LUMOAUTH_CLIENT_ID=${app.clientId}`);

// 4. Roles have read access only, so a change is refused.
try {
  await call('create_role', { name: 'Storefront manager' });
  console.log('create_role: allowed');
} catch (error) {
  console.log(`create_role: refused (${error.code ?? error.message})`);
}

await client.close();
