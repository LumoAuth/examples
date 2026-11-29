import type { PublicConfigStatus } from '@/lib/config';

interface ConfigCheckProps {
  config: PublicConfigStatus;
}

/**
 * First-run setup check. Lists every missing environment variable and links
 * directly to the LumoAuth Portal page that creates it.
 */
export function ConfigCheck({ config }: ConfigCheckProps) {
  return (
    <main className="page-shell">
      <section className="card setup-card" aria-labelledby="setup-heading">
        <div className="eyebrow">First-run configuration check</div>
        <h1 id="setup-heading">Finish configuring Coretable</h1>
        <p className="lead">
          Coretable runs against a LumoAuth sandbox organization. Set the missing variables in{' '}
          <code>examples/apps/coretable/.env</code>, or run <code>npm run seed</code> to create the
          customer organizations, roles, demo accounts, branding, and SCIM token automatically.
        </p>

        <div className="callout">
          <strong>Fastest path:</strong> copy <code>.env.example</code> to <code>.env</code>, add
          your <code>LUMOAUTH_ORG_ID</code> and <code>LUMOAUTH_API_KEY</code>, run{' '}
          <code>npm run seed</code>, and paste the printed values into <code>.env</code>.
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

        <h2 className="section-title">Enterprise SSO &amp; SCIM links in the LumoAuth Portal</h2>
        <div className="portal-grid">
          <div className="portal-box">
            <h3>Acme SAML 2.0 SSO</h3>
            <p className="muted">
              Route <code>acme.test</code> to the local SimpleSAMLphp container at{' '}
              <code>{config.samlIdpUrl}</code>.
            </p>
            <a href={config.samlPortalUrl} target="_blank" rel="noreferrer" className="link-inline">
              Add SAML identity provider →
            </a>
          </div>
          <div className="portal-box">
            <h3>Globex OpenID Connect SSO</h3>
            <p className="muted">
              Connect an OpenID Connect provider and route <code>globex.test</code> in the Portal.
            </p>
            <a href={config.oidcPortalUrl} target="_blank" rel="noreferrer" className="link-inline">
              Add OIDC identity provider →
            </a>
          </div>
          <div className="portal-box">
            <h3>Inbound SCIM 2.0</h3>
            <p className="muted">
              Push Acme users and groups from <code>mock-idp/scim-sync.mjs</code>.
            </p>
            <a href={config.scimPortalUrl} target="_blank" rel="noreferrer" className="link-inline">
              Open SCIM settings →
            </a>
          </div>
          <div className="portal-box">
            <h3>Signed Webhooks</h3>
            <p className="muted">
              Receive <code>organization.*</code> and <code>user.*</code> events in Express.
            </p>
            <a href={config.webhooksPortalUrl} target="_blank" rel="noreferrer" className="link-inline">
              Open Webhooks →
            </a>
          </div>
        </div>
      </section>
    </main>
  );
}
