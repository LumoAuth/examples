import type { AppConfig, MissingSetting } from '../lib/config';
import type { HealthResponse } from '../lib/api';

interface ConfigCheckProps {
  config: AppConfig;
  apiHealth?: HealthResponse | null;
  apiError?: string | null;
}

/**
 * First-run configuration gate. Names every missing frontend or backend
 * environment variable and links directly to the LumoAuth portal page where
 * an administrator creates it.
 */
export function ConfigCheck({ config, apiHealth, apiError }: ConfigCheckProps) {
  const combinedMissing: MissingSetting[] = [...config.missing];

  if (apiHealth && !apiHealth.configured) {
    for (const key of apiHealth.missing) {
      if (combinedMissing.some((item) => item.name === key)) continue;
      if (key === 'LUMOAUTH_API_KEY') {
        combinedMissing.push({
          name: 'LUMOAUTH_API_KEY',
          reason:
            'Organization API key (lmk_...) with the authz:check scope, created by an admin holding policies.view.',
          portalHref: `${config.portalBase}/settings/api-keys`,
          portalLabel: 'Create API key in portal',
        });
      } else {
        combinedMissing.push({
          name: key,
          reason: 'Required by the FastAPI documents API in the root .env file.',
          portalHref: config.portalBase,
          portalLabel: 'Open organization portal',
        });
      }
    }
  }

  return (
    <main className="center-shell">
      <section className="card" aria-labelledby="config-check-title">
        <div className="card-header">
          <div>
            <span className="badge badge-warn">First-run setup check</span>
            <h1 id="config-check-title" style={{ margin: '0.4rem 0 0', fontSize: '1.35rem' }}>
              Finish configuring Papertrail
            </h1>
          </div>
          <span className="badge">Northwind Labs</span>
        </div>

        <div className="card-body stack-md">
          <p className="muted" style={{ margin: 0 }}>
            Papertrail needs a LumoAuth organization, a public PKCE application, and an API key
            with <code>authz:check</code> so the FastAPI service can check and expand Zanzibar
            relationships.
          </p>

          <div className="callout">
            <strong>Fastest setup:</strong> copy <code>.env.example</code> to <code>.env</code>,
            set <code>LUMOAUTH_ORG_ID</code> and <code>LUMOAUTH_API_KEY</code>, run{' '}
            <code>npm run seed</code>, and paste the printed block into <code>.env</code>. Then
            restart <code>npm run dev</code>.
          </div>

          {apiError && (
            <div className="callout callout-warn">
              <strong>Documents API unreachable:</strong> Could not reach{' '}
              <code>{config.apiUrl}/health</code> ({apiError}). Start it with{' '}
              <code>npm run dev</code> or <code>uvicorn main:app --port 8000</code>.
            </div>
          )}

          {combinedMissing.length > 0 && (
            <div className="stack-sm">
              <h2 style={{ margin: 0, fontSize: '1rem' }}>
                Missing settings ({combinedMissing.length})
              </h2>
              {combinedMissing.map((item) => (
                <div
                  key={item.name}
                  className="callout"
                  style={{ display: 'grid', gap: '0.35rem' }}
                >
                  <div className="row-between">
                    <div className="row-wrap">
                      <code>{item.name}</code>
                      {item.command && <span className="badge">{item.command}</span>}
                    </div>
                    {item.portalHref && (
                      <a href={item.portalHref} target="_blank" rel="noreferrer">
                        {item.portalLabel ?? 'Open portal'} →
                      </a>
                    )}
                  </div>
                  <p className="muted" style={{ margin: 0, fontSize: '0.84rem' }}>
                    {item.reason}
                  </p>
                </div>
              ))}
            </div>
          )}

          <div className="callout" style={{ display: 'grid', gap: '0.4rem' }}>
            <strong>Zanzibar namespaces and initial tuples (portal step)</strong>
            <p className="muted" style={{ margin: 0, fontSize: '0.84rem' }}>
              LumoAuth authors Zanzibar namespaces and relation tuples in the portal. After running{' '}
              <code>npm run seed</code>, copy the schemas and tuples from{' '}
              <code>seed/zanzibar-blueprint.json</code> into your organization:
            </p>
            <div className="row-wrap">
              <a
                href={`${config.portalBase}/zanzibar/namespaces/create`}
                target="_blank"
                rel="noreferrer"
                className="btn btn-sm"
              >
                Create namespaces →
              </a>
              <a
                href={`${config.portalBase}/zanzibar/tuples/create`}
                target="_blank"
                rel="noreferrer"
                className="btn btn-sm"
              >
                Add relation tuples →
              </a>
              <a
                href="https://docs.lumoauth.dev/pricing-matrix"
                target="_blank"
                rel="noreferrer"
                className="btn btn-sm btn-ghost"
              >
                Check fine-grained authorization plan →
              </a>
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}
