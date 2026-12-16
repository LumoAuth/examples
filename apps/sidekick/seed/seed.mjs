#!/usr/bin/env node
// Checks your organization and prints what the next steps need. Run it as often
// as you like: it creates nothing in LumoAuth, because OpenClaw and Hermes
// register themselves with a code that a person approves.
import { randomBytes } from 'node:crypto';
import { call, getConfig, list } from './admin.mjs';

async function main() {
  const { baseUrl, orgId, portalUrl } = getConfig();

  const { data: org } = await call('GET', '/admin/organization');
  console.log(`Organization: ${org.name} (${orgId}) on ${baseUrl}`);

  const agents = (await list('/admin/agents')).filter((agent) => agent.name.startsWith('Sidekick '));
  console.log(agents.length ? 'Sidekick agents:' : 'Sidekick agents: none yet. Each host registers itself in step 2.');
  for (const agent of agents) console.log(`  ${agent.name} ${agent.agentId} ${agent.status}`);

  if (!process.env.OPENCLAW_GATEWAY_TOKEN) {
    console.log("\nAdd this line to .env. It is the secret of OpenClaw's Control UI:");
    console.log(`OPENCLAW_GATEWAY_TOKEN=${randomBytes(24).toString('hex')}`);
  }

  console.log('\nNext:');
  console.log('  1. docker compose up --build -d openclaw     (or hermes)');
  console.log('  2. docker compose exec openclaw /app/setup.sh');
  console.log('\nOptional, to answer approvals in a chat:');
  console.log(`  Slack:   ${portalUrl}/integrations/approval-channels/new/slack`);
  console.log(`  Discord: ${portalUrl}/integrations/approval-channels/new/discord`);
}

main().catch((error) => {
  console.error(`The seed failed: ${error.message}`);
  process.exitCode = 1;
});
