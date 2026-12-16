import { CircleDollarSign } from 'lucide-react';

export interface AgentBudget {
  max_api_calls_per_hour?: number;
  max_api_calls_per_day?: number;
  max_tokens_per_day?: number;
  max_cost_per_day_usd?: number;
}

const count = new Intl.NumberFormat('en-US');
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

const ROWS = [
  { key: 'max_tokens_per_day', label: 'Model tokens a day', format: count },
  { key: 'max_cost_per_day_usd', label: 'Model cost a day', format: usd },
  { key: 'max_api_calls_per_hour', label: 'LumoAuth API calls an hour', format: count },
  { key: 'max_api_calls_per_day', label: 'LumoAuth API calls a day', format: count },
] as const;

/** The limits of one agent. LumoAuth answers 429 after the agent reaches one of them. */
export function BudgetLimits({ budget }: { budget?: AgentBudget | null }) {
  const rows = ROWS.filter(({ key }) => budget?.[key] !== undefined);
  return (
    <div style={{ marginTop: '0.75rem', paddingTop: '0.75rem', borderTop: '1px solid var(--border)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.84rem', fontWeight: 600 }}>
        <CircleDollarSign size={15} aria-hidden="true" />
        Budget
      </div>
      {rows.length === 0 ? (
        <p className="muted" style={{ margin: '0.35rem 0 0', fontSize: '0.8rem' }}>
          This agent has no budget.
        </p>
      ) : (
        <dl className="muted" style={{ margin: '0.35rem 0 0', fontSize: '0.8rem' }}>
          {rows.map(({ key, label, format }) => (
            <div key={key} style={{ display: 'flex', justifyContent: 'space-between' }}>
              <dt>{label}</dt>
              <dd style={{ margin: 0 }}>{format.format(budget![key]!)}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
