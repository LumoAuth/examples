import { AlertTriangle, ExternalLink } from 'lucide-react';

export interface MissingSetting {
  name: string;
  reason: string;
  portalPath: string;
  portalLabel: string;
}

interface MissingConfigProps {
  domain: string;
  orgId?: string;
  missing: MissingSetting[];
}

export function MissingConfig({ domain, orgId, missing }: MissingConfigProps) {
  const base = domain.replace(/\/+$/, '');
  const slug = orgId || '<org>';

  return (
    <main style={{ maxWidth: 740, margin: '3rem auto', padding: '0 1.5rem' }}>
      <section className="card">
        <div className="card-header">
          <h1 className="card-title" style={{ fontSize: '1.25rem' }}>
            <AlertTriangle size={20} color="#b45309" aria-hidden="true" />
            Finish setting up Atlas Ops
          </h1>
          <span className="badge badge-warn">{missing.length} missing</span>
        </div>

        <p className="muted" style={{ marginTop: 0 }}>
          Copy <code>.env.example</code> to <code>.env</code>, run <code>npm run seed</code> at the app root, and
          restart the Fleet Console. Every missing setting below links to the LumoAuth portal page that creates it.
        </p>

        <ul style={{ listStyle: 'none', padding: 0, margin: '1rem 0', display: 'grid', gap: '0.75rem' }}>
          {missing.map((item) => {
            const href = `${base}/orgs/${slug}/portal/${item.portalPath.replace(/^\/+/, '')}`;
            return (
              <li
                key={item.name}
                style={{
                  border: '1px solid var(--border)',
                  borderRadius: 8,
                  padding: '0.85rem',
                  background: 'var(--bg)',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.75rem', flexWrap: 'wrap' }}>
                  <code>{item.name}</code>
                  <a
                    href={href}
                    target="_blank"
                    rel="noreferrer"
                    style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.84rem' }}
                  >
                    {item.portalLabel}
                    <ExternalLink size={14} aria-hidden="true" />
                  </a>
                </div>
                <p className="muted" style={{ margin: '0.35rem 0 0' }}>
                  {item.reason}
                </p>
              </li>
            );
          })}
        </ul>

        <pre
          style={{
            margin: 0,
            padding: '0.85rem',
            borderRadius: 8,
            background: '#111827',
            color: '#e5e7eb',
            fontSize: '0.8rem',
            overflowX: 'auto',
          }}
        >
{`cp .env.example .env
# Set LUMOAUTH_ORG_ID and LUMOAUTH_API_KEY in .env
npm run seed
npm run dev`}
        </pre>
      </section>
    </main>
  );
}
