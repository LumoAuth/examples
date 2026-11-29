import * as React from 'react';
import { AlertTriangle, CheckCircle2, ExternalLink, Terminal } from 'lucide-react';
import type { ConfigStatus } from '@/lib/config';

export function ConfigGuard({ status }: { status: ConfigStatus }) {
  const orgSlug = status.orgId || '<org>';
  const portalBase = `${status.baseUrl}/orgs/${orgSlug}/portal`;

  return (
    <main className="cg-guard-wrap">
      <section className="cg-card cg-guard">
        <header className="cg-guard-header">
          <div className="cg-brand">
            <span className="cg-brand-mark" aria-hidden="true">C</span>
            <div>
              <h1>Finish setting up Concierge</h1>
              <p className="cg-muted">
                {status.missingRequired.length} required setting
                {status.missingRequired.length === 1 ? ' is' : 's are'} missing from <code>.env</code>.
              </p>
            </div>
          </div>
          <span className="cg-badge cg-badge-warn">
            <AlertTriangle size={14} aria-hidden="true" />
            Setup required
          </span>
        </header>

        <div className="cg-guard-quickstart">
          <p className="cg-guard-step-title">
            <Terminal size={15} aria-hidden="true" />
            Fastest path: seed LumoAuth automatically
          </p>
          <p className="cg-muted">
            Copy <code>.env.example</code> to <code>.env</code>, set <code>LUMOAUTH_ORG_ID</code>{' '}
            and <code>LUMOAUTH_API_KEY</code>, then run <code>npm run seed</code> from{' '}
            <code>examples/apps/concierge</code>. Paste the printed values into <code>.env</code>{' '}
            and restart <code>npm run dev</code>.
          </p>
        </div>

        <ul className="cg-checklist" aria-label="Configuration settings">
          {status.checks.map((item) => (
            <li
              key={item.name}
              className={`cg-check-row ${item.present ? 'is-ok' : item.required ? 'is-missing' : 'is-optional'}`}
            >
              <span className="cg-check-icon" aria-hidden="true">
                {item.present ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />}
              </span>
              <div className="cg-check-body">
                <div className="cg-check-top">
                  <code>{item.name}</code>
                  <span className="cg-pill">
                    {item.present ? 'Configured' : item.required ? 'Missing' : 'Optional'}
                  </span>
                </div>
                <p className="cg-muted">{item.description}</p>
              </div>
              <a
                href={item.portalHref}
                target="_blank"
                rel="noreferrer"
                className="cg-link-btn"
              >
                {item.portalLabel}
                <ExternalLink size={13} aria-hidden="true" />
              </a>
            </li>
          ))}
        </ul>

        <footer className="cg-guard-footer">
          <span>
            To test the full Token Vault flow locally, tunnel ports <code>4103</code> and{' '}
            <code>4104</code> over HTTPS and add both custom OAuth connections in LumoAuth:
          </span>
          <a
            href={`${portalBase}/connections/create`}
            target="_blank"
            rel="noreferrer"
            className="cg-link-btn"
          >
            Add Token Vault connection
            <ExternalLink size={13} aria-hidden="true" />
          </a>
        </footer>
      </section>
    </main>
  );
}
