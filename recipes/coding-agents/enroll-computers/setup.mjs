// Prepares your organization for new computers: a new computer waits for your
// approval, the role "Developer" may enroll its own computer, and there is a
// token for computers that nobody signs in on. Run it again at any time: it
// then revokes the token of the last run and creates a new one.
//
//   node coding-agents/enroll-computers/setup.mjs
//
// The API key needs the scopes admin:tether:read, admin:tether:write,
// admin:roles:read and admin:roles:write.
import { api, call, ensure, list, printEnv } from '../../_lib/admin.mjs';

await call('PATCH', '/admin/tether/settings', { require_device_approval: true });

const role = await ensure('/admin/roles', (r) => r.slug === 'developer', {
  name: 'Developer',
  slug: 'developer',
  description: 'Writes code, and may connect a computer to Lumo Tether.',
});
const held = (await call('GET', `/admin/roles/${role.id}`)).data.permissions ?? [];
const permissions = new Set([...held.map((p) => p.slug ?? p), 'tether.enroll']);
await call('PUT', `/admin/roles/${role.id}/permissions`, { permissions: [...permissions] });

// LumoAuth shows a token once. It stops working after a day, and after two computers.
const name = 'Recipe computers';
for (const old of await list('/admin/tether/enrollment-tokens')) {
  if (old.name === name && old.state === 'active') await call('POST', `/admin/tether/enrollment-tokens/${old.id}/revoke`);
}
const { data: token } = await call('POST', '/admin/tether/enrollment-tokens', { name, expires_in_days: 1, max_uses: 2 });

console.log(`Device approval is on. The role "${role.name}" may enroll a computer by signing in.
The token "${token.name}" works for ${token.max_uses} computers, until ${token.expires_at}.`);
printEnv({ ORG_URL: api.replace(/\/api\/v1$/, ''), TETHER_TOKEN: token.token, INVENTORY: 'ada-laptop,ben-laptop' });
