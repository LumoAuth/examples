import type { PublicConfigStatus } from '@/lib/config';

interface ConfigCheckProps {
  config: PublicConfigStatus;
}

/**
 * First-run configuration check. Names every missing environment variable and
 * links straight to the LumoAuth Portal page that creates it.
 */
export function ConfigCheck({ config }: ConfigCheckProps) {
  return (
    <main className="page-shell">
      <section className="card setup-card" aria-labelledby="setup-heading">
        <div className="eyebrow">First-run configuration check</div>
        <h1 id="setup-heading">Finish configuring Northgrid Wiki</h1>
        <p className="lead">
          Northgrid uses LumoAuth as the company identity provider across an OpenID Connect wiki and
          a SAML 2.0 ERP. Set the missing variables in <code>examples/apps/northgrid/.env</code>, or
          run <code>npm run seed</code> to create the OIDC application, MFA policy, groups, and
          sample employees automatically.
        </p>

        <div className="callout">
          <strong>Fastest path:</strong> copy <code>.env.example</code> to <code>.env</code>, set{' '}
          <code>LUMOAUTH_ORG_ID</code> and <code>LUMOAUTH_API_KEY</code>, run{' '}
          <code>npm run seed</code>, and paste the printed lines into <code>.env</code>.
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

        <h2 className="section-title">Enterprise IdP links in the LumoAuth Portal</h2>
        <div className="portal-grid">
          <div className="portal-box">
            <h3>LDAP Directory (OpenLDAP)</h3>
            <p className="muted">
              Connect LumoAuth to your public LDAPS directory matching <code>directory/users.ldif</code>.
            </p>
            <a href={config.ldapPortalUrl} target="_blank" rel="noreferrer" className="link-inline">
              Add LDAP directory →
            </a>
          </div>
          <div className="portal-box">
            <h3>Northgrid ERP (SAML 2.0)</h3>
            <p className="muted">
              Register the SAML Service Provider at <code>{config.erpBrowserUrl}</code>.
            </p>
            <a href={config.samlCreateUrl} target="_blank" rel="noreferrer" className="link-inline">
              Create SAML application →
            </a>
          </div>
          <div className="portal-box">
            <h3>Signing Keys &amp; KMS</h3>
            <p className="muted">
              Rotate signing keys with zero downtime or bind AWS KMS, Google Cloud KMS, or Azure Key Vault.
            </p>
            <a href={config.signingKeysPortalUrl} target="_blank" rel="noreferrer" className="link-inline">
              Open Signing keys →
            </a>
          </div>
          <div className="portal-box">
            <h3>Outbound SCIM &amp; HRIS Sync</h3>
            <p className="muted">
              Push leavers from HRIS sync and LumoAuth directly to the ERP SCIM receiver.
            </p>
            <a href={config.hrisPortalUrl} target="_blank" rel="noreferrer" className="link-inline">
              Open HRIS sync →
            </a>
          </div>
        </div>
      </section>
    </main>
  );
}
