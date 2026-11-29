import type { PublicConfigStatus } from '@/lib/config';

interface ConfigCheckProps {
  config: PublicConfigStatus;
}

/**
 * First-run setup gate. Names every missing environment variable and links
 * directly to the LumoAuth portal page where an administrator creates it.
 */
export function ConfigCheck({ config }: ConfigCheckProps) {
  return (
    <main className="page-shell">
      <section className="card setup-card" aria-labelledby="setup-heading">
        <div className="eyebrow">First-run setup check</div>
        <h1 id="setup-heading">Finish configuring Deskmate</h1>
        <p className="lead">
          Deskmate connects two LumoAuth organizations through Cross App Access (ID-JAG).
          Set the missing variables in <code>examples/apps/deskmate/.env</code>, or run{' '}
          <code>npm run seed</code> to provision both organizations automatically.
        </p>

        <div className="callout">
          <strong>Fastest path:</strong> copy <code>.env.example</code> to <code>.env</code>,
          add your Organization A and Organization B slugs and Admin API keys, run{' '}
          <code>npm run seed</code>, and paste the printed block back into <code>.env</code>.
        </div>

        <h2 className="section-title">Missing settings ({config.missing.length})</h2>
        <ul className="missing-list">
          {config.missing.map((item) => (
            <li key={item.name} className="missing-item">
              <div className="missing-head">
                <code className="env-name">{item.name}</code>
                {item.portalHref && (
                  <a
                    href={item.portalHref}
                    target="_blank"
                    rel="noreferrer"
                    className="link-inline"
                  >
                    {item.portalLabel} →
                  </a>
                )}
                {item.command && <code className="cmd-chip">{item.command}</code>}
              </div>
              <p className="muted">{item.reason}</p>
            </li>
          ))}
        </ul>

        <div className="portal-grid">
          <div className="portal-box">
            <h3>Organization A (Identity Provider)</h3>
            <p className="muted">
              Issues employee ID tokens and signs Cross App Access identity assertions (ID-JAGs).
            </p>
            <a
              href={config.idpDelegationUrl}
              target="_blank"
              rel="noreferrer"
              className="link-inline"
            >
              Open Cross-app access in Organization A →
            </a>
          </div>
          <div className="portal-box">
            <h3>Organization B (Wiki Resource Server)</h3>
            <p className="muted">
              Trusts Organization A and redeems ID-JAGs for <code>wiki:read</code> access tokens.
            </p>
            <a
              href={config.wikiDelegationUrl}
              target="_blank"
              rel="noreferrer"
              className="link-inline"
            >
              Open Cross-app access in Organization B →
            </a>
          </div>
        </div>
      </section>
    </main>
  );
}
