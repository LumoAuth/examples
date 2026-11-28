// Turns on passkey sign-in for the organization, through the Admin API.
//
//   node sign-in/passkeys/setup.mjs
//
// The API key needs admin:settings:read and admin:settings:write.
import { call } from '../../_lib/admin.mjs';

// The sign-in settings take a partial update: the other settings keep their values.
await call('PATCH', '/admin/settings/authentication', { passkey_enabled: true });

const settings = (await call('GET', '/admin/settings/authentication')).data;
const policy = settings.mfa_policy;
const yesNo = (flag) => (flag ? 'yes' : 'no');
console.log(`passkeys: ${settings.passkey_enabled ? 'on' : 'off'}, FIDO-certified authenticators only: ${yesNo(settings.passkeys?.require_certified_authenticator)}`);
// The MFA policy decides whether a passkey sign-in also counts as the second factor.
console.log(`a passkey counts as both factors: ${yesNo(policy.allowed_factors.includes('passkey') && policy.passwordless_passkey)}`);
