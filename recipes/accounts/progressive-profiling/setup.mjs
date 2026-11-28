// Creates the application of the recipe and turns progressive profiling on,
// with two rules. Run it again at any time.
//
//   node accounts/progressive-profiling/setup.mjs        turn it on
//   node accounts/progressive-profiling/setup.mjs off    turn it off again
//
// The API key needs the scopes admin:clients:write and admin:settings:write.
// The rules count for every person who signs in to the organization, so use
// an organization for tests.
import { call, ensure, printEnv } from '../../_lib/admin.mjs';

const appUrl = process.env.APP_URL ?? 'http://localhost:3000';

// Each rule asks its fields once. The first rule asks at the next sign-in.
// The second rule waits until the third sign-in of the person.
const rules = [
  {
    id: 'job_title',
    trigger: 'always',
    fields: [{ key: 'job_title', label: 'Job title', type: 'text', required: true }],
  },
  {
    id: 'team_size',
    trigger: 'login_count >= 3',
    fields: [{ key: 'team_size', label: 'Team size', type: 'select', options: ['1 to 10', '11 to 50', 'More than 50'], required: true }],
  },
];

if (process.argv[2] === 'off') {
  await call('PATCH', '/admin/settings/auth', { progressive_profiling: { enabled: false, rules: [] } });
  console.log('Progressive profiling is off.');
  process.exit(0);
}

// A public application signs in with PKCE and has no secret to keep. It asks
// for abac:read to read the attributes of the signed-in person, and the
// answers are among them.
const scopes = ['openid', 'profile', 'email', 'abac:read'];
const redirectUris = [`${appUrl}/auth/callback`];
const application = await ensure('/admin/clients', (c) => c.name === 'Acme Onboarding', {
  name: 'Acme Onboarding',
  redirectUris,
  scopes,
  isConfidential: false,
});
await call('PATCH', `/admin/clients/${application.clientId}`, { redirectUris, scopes });

await call('PATCH', '/admin/settings/auth', { progressive_profiling: { enabled: true, rules } });

console.log('The application "Acme Onboarding" is ready, and progressive profiling is on with two rules.');
printEnv({ LUMOAUTH_CLIENT_ID: application.clientId });
