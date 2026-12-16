#!/usr/bin/env node
// Tells LumoAuth that the sessions of one person are stolen, the way an identity
// provider does: with a signed CAEP event "session-revoked".
//
//   npm run signal                                  the analyst of .env
//   npm run signal -- --email someone@example.com   another account
//   npm run signal -- --dry-run                     prints the event, sends nothing
//
// LumoAuth reads the public key from /ssf/jwks.json, so the receiver must run.
import { loadDotEnv, readConfig } from '../receiver/src/config.mjs';
import { loadSigningKey, pushSignal, signSessionRevoked } from '../receiver/src/ssf.mjs';

loadDotEnv();
const config = readConfig();
const args = process.argv.slice(2);
const email = args.includes('--email') ? args[args.indexOf('--email') + 1] : config.analystEmail;

const signal = signSessionRevoked(loadSigningKey(config.keyPath), {
  ...config.inbound,
  email,
  reason: 'An identity provider reported a stolen session',
});
console.log('Signed event:');
console.log(JSON.stringify({ header: signal.header, payload: signal.payload }, null, 2));
if (args.includes('--dry-run')) process.exit(0);

const missing = [
  ['LUMOAUTH_ORG_ID', config.orgId],
  ['RECEIVER_PUBLIC_URL', config.inbound.issuer],
  ['SSF_INBOUND_STREAM_ID', config.inbound.streamId],
  ['SSF_INBOUND_BEARER', config.inbound.bearer],
].filter(([, value]) => !value).map(([name]) => name);
if (missing.length > 0) {
  console.error(`\nNo value in .env for ${missing.join(', ')}. Add the receiver at ${config.portal}/agent-guard/security-signals?tab=receivers`);
  process.exit(1);
}

const answer = await pushSignal({ ...config, ...config.inbound }, signal.jwt);
if (answer.error) {
  console.error(`\nLumoAuth answered ${answer.status}: ${answer.error}`);
  process.exit(1);
}
console.log(`\nLumoAuth answered 202. It looks for an account with the address ${email} and ends its sessions.`);
