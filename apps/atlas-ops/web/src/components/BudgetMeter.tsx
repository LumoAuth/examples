import { CircleDollarSign, OctagonX } from 'lucide-react';

export interface AgentBudget {
  max_api_calls_per_hour?: number;
  max_api_calls_per_day?: number;
  max_tokens_per_day?: number;
  max_cost_per_day_usd?: number;
  api_calls_this_hour?: number;
  api_calls_today?: number;
  tokens_used_today?: number;
  cost_today_usd?: number;
  exhausted?: boolean;
}

const ROWS = [
  { label: 'Model tokens today', used: 'tokens_used_today', max: 'max_tokens_per_day', kind: 'count' },
  { label: 'Model spend today', used: 'cost_today_usd', max: 'max_cost_per_day_usd', kind: 'usd' },
  { label: 'API calls this hour', used: 'api_calls_this_hour', max: 'max_api_calls_per_hour', kind: 'count' },
  { label: 'API calls today', used: 'api_calls_today', max: 'max_api_calls_per_day', kind: 'count' },
] as const;

const fmtCount = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
const fmtUsd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

export function BudgetMeter({ budget }: { budget?: AgentBudget | null }) {
  const safe = budget ?? {};
  const rows = ROWS.filter((row) => typeof safe[row.max] === 'number' && (safe[row.max] as number) > 0).map((row) => {
    const max = safe[row.max] as number;
    const used = (safe[row.used] as number | undefined) ?? 0;
    return { ...row, max, used, share: Math.min(1, used / max) };
  });

  const stopped = safe.exhausted === true || rows.some((r) => r.share >= 1);

  return (
    <div style={{ marginTop: '0.75rem', paddingTop: '0.75rem', borderTop: '1px solid var(--border)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.84rem', fontWeight: 600 }}>
        <CircleDollarSign size={15} aria-hidden="true" />
        Daily budget
      </div>
      {stopped && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            color: 'var(--danger)',
            fontSize: '0.8rem',
            fontWeight: 600,
            marginTop: 4,
          }}
        >
          <OctagonX size={14} aria-hidden="true" />
          Limit reached — LumoAuth refuses new calls with HTTP 429 until the window resets.
        </div>
      )}
      {rows.length === 0 ? (
        <p className="muted" style={{ margin: '0.35rem 0 0', fontSize: '0.8rem' }}>
          No budget policy configured for this agent.
        </p>
      ) : (
        rows.map((row) => {
          const fillClass = row.share >= 1 ? 'meter-fill danger' : row.share >= 0.8 ? 'meter-fill warn' : 'meter-fill';
          const formatVal = (v: number) => (row.kind === 'usd' ? fmtUsd.format(v) : fmtCount.format(v));
          return (
            <div key={row.label} className="meter-row">
              <div className="meter-head">
                <span>{row.label}</span>
                <span className="muted">
                  {formatVal(row.used)} of {formatVal(row.max)}
                </span>
              </div>
              <div
                className="meter-track"
                role="progressbar"
                aria-label={row.label}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(row.share * 100)}
              >
                <div className={fillClass} style={{ width: `${row.share * 100}%` }} />
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}
