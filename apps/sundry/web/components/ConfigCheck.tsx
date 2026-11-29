import * as React from 'react';
import { AlertTriangle, CheckCircle2, ExternalLink, Terminal } from 'lucide-react';
import type { ConfigStatus } from '@/lib/config';

export function ConfigCheck({ status }: { status: ConfigStatus }) {
  const orgSlug = status.orgId || '<org>';
  const portalBase = `${status.baseUrl}/orgs/${orgSlug}/portal`;

  return (
    <main className="sn-guard-wrap">
      <section className="sn-card sn-guard">
        <header className="sn-guard-header">
          <div className="sn-brand-row">
            <span className="sn-brand-mark" aria-hidden="true">S</span>
            <div>
              <h1>Finish setting up Sundry</h1>
              <p className="sn-muted">
                {status.missingRequired.length} required setting
                {status.missingRequired.length === 1 ? ' is' : 's are'} missing from <code>.env</code>.
              </p>
            </div>
          </div>
          <span className="sn-badge sn-badge-warn">
            <AlertTriangle size={14} aria-hidden="true" />
            Setup required
          </span>
        </header>

        <div className="sn-quickstart">
          <p className="sn-quickstart-title">
            <Terminal size={15} aria-hidden="true" />
            Fastest path: seed every resource automatically
          </p>
          <p className="sn-muted">
            Copy <code>.env.example</code> to <code>.env</code>, fill in <code>LUMOAUTH_ORG_ID</code>{' '}
            and <code>LUMOAUTH_API_KEY</code>, then run <code>npm run seed</code> inside{' '}
            <code>examples/apps/sundry</code>. Paste the printed values into <code>.env</code> and
            restart <code>npm run dev</code>.
          </p>
        </div>

        <ul className="sn-checklist" aria-label="Configuration settings">
          {status.checks.map((item) => (
            <li
              key={item.name}
              className={`sn-check-row ${
                item.present ? 'is-ok' : item.required ? 'is-missing' : 'is-optional'
              }`}
            >
              <span className="sn-check-icon" aria-hidden="true">
                {item.present ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />}
              </span>
              <div className="sn-check-body">
                <div className="sn-check-top">
                  <code>{item.name}</code>
                  <span className="sn-pill">
                    {item.present ? 'Configured' : item.required ? 'Missing' : 'Optional'}
                  </span>
                </div>
                <p className="sn-muted sn-small">{item.description}</p>
              </div>
              <a
                href={item.portalHref}
                target="_blank"
                rel="noreferrer"
                className="sn-link-btn"
              >
                {item.portalLabel}
                <ExternalLink size={13} aria-hidden="true" />
              </a>
            </li>
          ))}
        </ul>

        <footer className="sn-guard-footer">
          <span className="sn-muted sn-small">
            After seeding, confirm adaptive risk thresholds and CAPTCHA placements in the portal:
          </span>
          <div className="sn-footer-links">
            <a
              href={`${portalBase}/settings/adaptive-auth`}
              target="_blank"
              rel="noreferrer"
              className="sn-link-btn"
            >
              Adaptive security
              <ExternalLink size={13} aria-hidden="true" />
            </a>
            <a
              href={`${portalBase}/integrations/captcha`}
              target="_blank"
              rel="noreferrer"
              className="sn-link-btn"
            >
              CAPTCHA &amp; bot protection
              <ExternalLink size={13} aria-hidden="true" />
            </a>
          </div>
        </footer>
      </section>
    </main>
  );
}
