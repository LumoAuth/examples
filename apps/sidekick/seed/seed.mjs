#!/usr/bin/env node
// Idempotent setup script for Sidekick:
//   1. Verifies your organization through GET /admin/organization.
//   2. Lists existing enrolled agents through GET /admin/agents without
//      creating one (personal agents enroll themselves with a device-style code).
//   3. Optionally registers an event webhook through POST /admin/webhooks when
//      SIDEKICK_WEBHOOK_URL is a public https:// address.
//   4. Prints the exact portal URLs to add a Slack or Discord approval channel.
//
// Usage:
//   npm run seed
import { call, ensure, getConfig, list, loadEnv, printEnv } from './admin.mjs';

const AGENT_WEBHOOK_EVENTS = [
  'agent.created',
  'agent.updated',
  'agent.revoked',
  'agent.budget_exhausted',
];

function isPublicHttpsUrl(raw) {
  if (!raw) return false;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    return host !== 'localhost' && host !== '127.0.0.1' && host !== '::1';
  } catch {
    return false;
  }
}

async function main() {
  loadEnv();
  const cfg = getConfig({ requireApiKey: true });

  console.log(`Sidekick seed -> ${cfg.baseUrl} (organization: ${cfg.orgId})`);

  // 1. Verify organization access with the Admin API key.
  const orgResp = await call('GET', '/admin/organization');
  const org = orgResp?.data ?? orgResp;
  console.log(`  ✓ Organization verified: ${org?.name ?? cfg.orgId} (${org?.slug ?? cfg.orgId})`);

  // 2. Check existing agents. Sidekick intentionally does NOT pre-register an
  //    agent here: OpenClaw and Hermes enroll themselves via POST /agents/enrollments
  //    with a machine-generated EC P-256 key and a code approved in the portal.
  const agents = await list('/admin/agents');
  const sidekickAgents = agents.filter((a) =>
    /sidekick|openclaw|hermes/i.test(String(a?.name ?? '')),
  );
  if (sidekickAgents.length > 0) {
    console.log(`  ✓ Found ${sidekickAgents.length} enrolled personal agent(s):`);
    for (const a of sidekickAgents) {
      const id = a.agentId ?? a.id;
      const status = a.status ?? (a.isActive === false ? 'inactive' : 'active');
      console.log(`      - ${a.name} (${id}) [${status}]`);
    }
  } else {
    console.log('  • No Sidekick agent enrolled yet (expected: the host enrolls itself during setup).');
  }

  // 3. Optionally create an idempotent webhook for agent lifecycle events when
  //    the developer provided a public https:// endpoint.
  const envOut = {
    LUMOAUTH_URL: cfg.baseUrl,
    LUMOAUTH_ORG_ID: cfg.orgId,
    LUMOAUTH_DASHBOARD_URL: cfg.portalUrl,
  };

  const webhookUrl = (process.env.SIDEKICK_WEBHOOK_URL || '').trim();
  if (webhookUrl) {
    if (!isPublicHttpsUrl(webhookUrl)) {
      console.log(
        `  ! Skipping SIDEKICK_WEBHOOK_URL (${webhookUrl}): LumoAuth Admin API webhooks require a public https:// URL.`,
      );
    } else {
      const { item: webhook, created } = await ensure(
        '/admin/webhooks',
        (w) => w.url === webhookUrl,
        {
          url: webhookUrl,
          events: AGENT_WEBHOOK_EVENTS,
          isActive: true,
          type: 'custom',
        },
      );
      console.log(
        created
          ? `  ✓ Created agent-event webhook #${webhook.id} -> ${webhookUrl}`
          : `  ✓ Reusing existing agent-event webhook #${webhook.id} -> ${webhookUrl}`,
      );
      envOut.SIDEKICK_WEBHOOK_ID = webhook.id;
      if (webhook.secret) {
        envOut.SIDEKICK_WEBHOOK_SECRET = webhook.secret;
        console.log('    (Signing secret shown once; save SIDEKICK_WEBHOOK_SECRET in .env.)');
      }
    }
  } else {
    console.log('  • SIDEKICK_WEBHOOK_URL not set: skipping optional event webhook.');
  }

  // 4. Approval channels (Slack / Discord) take third-party bot credentials and
  //    require interactive step-up authentication in the LumoAuth portal.
  const slackSetupUrl = `${cfg.portalUrl}/integrations/approval-channels/new/slack`;
  const discordSetupUrl = `${cfg.portalUrl}/integrations/approval-channels/new/discord`;
  const slackHookUrl = `${cfg.baseUrl}/orgs/${encodeURIComponent(cfg.orgId)}/hooks/approvals/slack`;
  const discordHookUrl = `${cfg.baseUrl}/orgs/${encodeURIComponent(cfg.orgId)}/hooks/approvals/discord`;

  console.log('\nNext: connect a Slack or Discord approval channel in the portal');
  console.log('  Approval channels require third-party bot credentials and step-up sign-in,');
  console.log('  so LumoAuth configures them in the portal rather than through the Admin API:');
  console.log(`    Slack form:       ${slackSetupUrl}`);
  console.log(`    Slack callback:   ${slackHookUrl}`);
  console.log(`    Discord form:     ${discordSetupUrl}`);
  console.log(`    Discord callback: ${discordHookUrl}`);
  console.log('  Turn on "Send approval requests from AI agents (LumoAuth Guard)" and click "Test connection".');
  console.log('  No Slack workspace handy? Run `npm run dev` and open http://localhost:4310 to use the local inspector.');

  printEnv(envOut);
}

main().catch((err) => {
  console.error(`✗ Sidekick seed failed: ${err.message}`);
  process.exitCode = 1;
});
