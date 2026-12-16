#!/usr/bin/env node
// The attack drill: one wrong password for each of the five drill accounts, from
// this machine. LumoAuth sees one source that fails against many accounts, which
// is password spraying.
//
//   npm run attack -- --org <slug>            sends the five sign-ins
//   npm run attack -- --org <slug> --dry-run  sends nothing
//
// The script starts only when you repeat the slug of LUMOAUTH_ORG_ID, or when the
// slug starts with "sandbox-". Use an organization that serves no real users.
import { loadDotEnv, readConfig } from '../receiver/src/config.mjs';

loadDotEnv();
const config = readConfig();
const args = process.argv.slice(2);
const confirmed = args.includes('--org') ? args[args.indexOf('--org') + 1] : '';

if (!config.orgId) {
  console.error('LUMOAUTH_ORG_ID has no value in .env.');
  process.exit(1);
}
if (confirmed !== config.orgId && !(confirmed === '' && config.orgId.startsWith('sandbox-'))) {
  console.error(`Nothing sent. This drill attacks the organization "${config.orgId}" with wrong passwords.`);
  console.error(`If it is a test organization, run: npm run attack -- --org ${config.orgId}`);
  process.exit(2);
}

const domain = config.analystEmail.split('@')[1];
const endpoint = `${config.issuer}/oauth/login/json`;
console.log(`POST ${endpoint}`);
let blocked = 0;
let unexpected = 0;
for (let n = 1; n <= 5; n++) {
  const email = `spray-test-${n}@${domain}`;
  if (args.includes('--dry-run')) {
    console.log(`  ${email}  not sent`);
    continue;
  }
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': 'watchfloor-drill' },
    body: JSON.stringify({ email, password: 'Wrong-password-of-the-drill-1' }),
  });
  if (response.status === 429) blocked++;
  else if (response.status !== 401) unexpected++;
  // A rate limit and a block get the same answer, so an attacker cannot tell them apart.
  const meaning = { 401: 'wrong password', 429: 'refused by a rate limit or a block' };
  console.log(`  ${email}  ${response.status} ${meaning[response.status] ?? (await response.text()).slice(0, 160)}`);
  await new Promise((resolve) => setTimeout(resolve, 300));
}
if (args.includes('--dry-run')) process.exit(0);

if (unexpected > 0) process.exit(1);
if (blocked > 0) {
  console.log(`\nLumoAuth refused ${blocked} of 5 sign-ins before it checked the password. The rule counts only wrong passwords,
so this run may open no incident. Look at the block list in the portal, or wait 30 minutes and run the drill again.`);
} else console.log(`\nThe rule runs once a minute. Watch ${config.localUrl} and ${config.portal}/security/threat-detection`);
