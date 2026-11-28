// Switches the Personal Agent Protocol on for one Company domain, with two
// scopes, the website as interface, and the hosted tasks and feedback
// endpoints. Run it again at any time: it writes the same settings.
//
//   node personal-agents/accept-personal-agents/setup.mjs
//
// The API key needs the scope admin:settings:write. COMPANY_DOMAIN is your
// domain, for example shop.example.com.
import { call, printEnv } from '../../_lib/admin.mjs';

const domain = process.env.COMPANY_DOMAIN ?? 'shop.example.com';

await call('PUT', '/admin/personal-agent-protocol', {
  enabled: true,
  organization: { name: 'Northwind Outdoor' },
  domains: [domain],
  // A personal agent reads each description to choose the scopes of a task.
  scopes: {
    'orders:read': {
      description: 'See your orders and returns. Needed to track an order or to find one to return.',
      changes: 'none',
      personal_data: true,
    },
    'orders:write': {
      description: 'Return or exchange items. Needed for any change to an order.',
      changes: 'irreversible',
      personal_data: true,
    },
  },
  web: { listed: true },
  tasks: {
    mode: 'hosted',
    excluded_tasks: [
      { task: 'Close an account' },
      {
        task: 'Pay with a gift card',
        alternative: {
          instructions: 'Gift cards are redeemed at the checkout of the website.',
          references: [{ type: 'web', url: `https://${domain}/checkout` }],
        },
      },
    ],
    feedback: 'hosted',
  },
});

const { data } = await call('GET', '/admin/personal-agent-protocol');
console.log(`Personal Agent Protocol: ${data.active ? 'on' : 'off'} for ${data.settings.domains.join(', ')}`);
for (const document of data.documents) {
  console.log(`  serve ${document.serve_at.poppy_json}`);
  console.log(`   from ${document.hosted.poppy_json}`);
}
printEnv({ COMPANY_DOMAIN: domain });
