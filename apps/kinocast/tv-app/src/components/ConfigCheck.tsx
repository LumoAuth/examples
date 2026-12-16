import type { AppConfig, MissingSetting } from '../lib/config';
import type { HealthResponse } from '../lib/api';

interface ConfigCheckProps {
  config: AppConfig;
  apiHealth: HealthResponse | null;
  apiError: string | null;
}

/**
 * First-run configuration check. Names every missing frontend or API setting
 * and links directly to the LumoAuth portal page where an administrator creates it.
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
            'Organization API key (lmk_...) with authz:check (admin holding policies.view) plus admin:sessions:write.',
          portalHref: `${config.portalBase}/settings/api-keys`,
          portalLabel: 'Create API key in portal',
        });
      } else if (key.startsWith('HOUSEHOLD_CLIENT_')) {
        combinedMissing.push({
          name: key,
          reason: 'Credentials of the "Kinocast Household" application, which signs people in to the phone page.',
          command: 'npm run seed',
          portalHref: `${config.portalBase}/applications`,
          portalLabel: 'Open applications in portal',
        });
      } else if (key === 'SESSION_SECRET') {
        combinedMissing.push({
          name: key,
          reason: 'A random value that signs the session cookie of the phone page. The seed script prints one.',
          command: 'npm run seed',
        });
      } else if (key === 'LUMOAUTH_CLIENT_ID') {
        combinedMissing.push({
          name: 'LUMOAUTH_CLIENT_ID',
          reason:
            'Client ID of the public "Kinocast Living Room TV" application with Device Authorization Grant enabled.',
          command: 'npm run seed',
          portalHref: `${config.portalBase}/applications`,
          portalLabel: 'Open applications in portal',
        });
      } else {
        combinedMissing.push({
          name: key,
          reason: 'Required by the Kinocast Express streaming API in the root .env file.',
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
            <h1 id="config-check-title" style={{ margin: '0.45rem 0 0', fontSize: '1.45rem' }}>
              Finish configuring Kinocast
            </h1>
          </div>
          <span className="badge">Northwind Labs</span>
        </div>

        <div className="card-body stack-md">
          <p className="muted" style={{ margin: 0 }}>
            Kinocast needs a LumoAuth organization, a public TV application with the Device
            Authorization Grant, and an organization API key for household Zanzibar checks and
            remote device sign-out.
          </p>

          <div className="callout">
            <strong>Fastest setup:</strong> copy <code>.env.example</code> to <code>.env</code>,
            set <code>LUMOAUTH_ORG_ID</code> and <code>LUMOAUTH_API_KEY</code>, run{' '}
            <code>npm run seed</code>, and paste the printed values into <code>.env</code>. Then
            restart <code>npm run dev</code>.
          </div>

          {apiError && (
            <div className="callout callout-warn">
              <strong>Streaming API unreachable:</strong> Could not reach{' '}
              <code>{config.apiUrl}/health</code> ({apiError}). Start both services with{' '}
              <code>npm run dev</code>.
            </div>
          )}

          {combinedMissing.length > 0 && (
            <div className="stack-sm">
              <h2 style={{ margin: 0, fontSize: '1rem' }}>
                Missing settings ({combinedMissing.length})
              </h2>
              {combinedMissing.map((item) => (
                <div key={item.name} className="callout stack-sm">
                  <div className="row-between">
                    <div className="row-wrap">
                      <code>{item.name}</code>
                      {item.command && <span className="badge">{item.command}</span>}
                    </div>
                    {item.portalHref && (
                      <a href={item.portalHref} target="_blank" rel="noreferrer">
                        {item.portalLabel ?? 'Open portal'} &rarr;
                      </a>
                    )}
                  </div>
                  <p className="muted" style={{ margin: 0, fontSize: '0.86rem' }}>
                    {item.reason}
                  </p>
                </div>
              ))}
            </div>
          )}

          <div className="callout stack-sm">
            <strong>Household relationships and social sign-in (portal steps)</strong>
            <p className="muted" style={{ margin: 0, fontSize: '0.86rem' }}>
              After running <code>npm run seed</code>, add the <code>household</code> and{' '}
              <code>profile</code> Zanzibar namespaces and tuples from{' '}
              <code>seed/zanzibar-blueprint.json</code>, and optionally connect Google so viewers
              can sign in on their phone with one tap:
            </p>
            <div className="row-wrap">
              <a
                href={`${config.portalBase}/zanzibar/namespaces/create`}
                target="_blank"
                rel="noreferrer"
                className="btn btn-sm"
              >
                Create Zanzibar namespaces &rarr;
              </a>
              <a
                href={`${config.portalBase}/zanzibar/tuples/create`}
                target="_blank"
                rel="noreferrer"
                className="btn btn-sm"
              >
                Add household tuples &rarr;
              </a>
              <a
                href={`${config.portalBase}/social-login`}
                target="_blank"
                rel="noreferrer"
                className="btn btn-sm"
              >
                Configure Google sign-in &rarr;
              </a>
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}
