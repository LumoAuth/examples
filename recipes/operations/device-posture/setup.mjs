// Creates what the recipe needs: an attribute policy, and an application
// that may ask for the scope of the check. Run it again at any time.
//
//   node operations/device-posture/setup.mjs
//
// The API key needs the scopes admin:abac:write and admin:clients:write. The
// person who created the key must be an administrator of the organization.
import { call, ensure, printEnv } from '../../_lib/admin.mjs';

// LumoAuth fills the `device` attributes from your device tool when a policy
// is evaluated. They describe the managed device that was last seen for the
// person, not the device that sends the request.
const policy = await ensure('/abac/policies', (p) => p.name === 'Export needs a compliant device', {
  name: 'Export needs a compliant device',
  description: 'A person may export a report when their managed device is trusted and compliant.',
  resourceType: 'report',
  action: 'export',
  effect: 'allow',
  priority: 100,
  conditions: {
    operator: 'AND',
    conditions: [
      { subject: 'device.trusted', operator: 'equals', value: true },
      { subject: 'device.compliant', operator: 'equals', value: true },
    ],
  },
});

// The check takes the access token of a signed-in person with the scope
// abac:read. A public application signs in with PKCE and has no secret.
const scopes = ['openid', 'profile', 'email', 'abac:read'];
const redirectUris = [`${process.env.APP_URL ?? 'http://localhost:3000'}/auth/callback`];
const application = await ensure('/admin/clients', (c) => c.name === 'Acme Reports', {
  name: 'Acme Reports',
  redirectUris,
  scopes,
  isConfidential: false,
});
await call('PATCH', `/admin/clients/${application.clientId}`, { redirectUris, scopes });

console.log(`The policy "${policy.name}" and the application "${application.name}" are ready.`);
printEnv({ LUMOAUTH_CLIENT_ID: application.clientId });
