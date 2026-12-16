import * as React from 'react';

import { BudgetMeter } from '@/components/budget-meter';

export default function Demo() {
  return (
    <BudgetMeter
      agentName="Invoice Copilot"
      budget={{
        max_api_calls_per_hour: 200,
        api_calls_this_hour: 64,
        max_tokens_per_day: 2_000_000,
        tokens_used_today: 1_720_000,
        max_cost_per_month_usd: 250,
        cost_this_month_usd: 96.4,
      }}
    />
  );
}

export function States() {
  return (
    <div className="grid w-full grid-cols-1 max-w-3xl items-start gap-4 md:grid-cols-2">
      <BudgetMeter agentName="Triage agent" budget={{}} />
      <BudgetMeter
        agentName="Deploy agent"
        budget={{ max_api_calls_per_day: 500, api_calls_today: 500, max_cost_per_day_usd: 20, cost_today_usd: 11.25, exhausted: true }}
      />
    </div>
  );
}
