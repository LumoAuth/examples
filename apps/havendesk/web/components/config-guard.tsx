import * as React from 'react';
import { AlertTriangle, CheckCircle2, ExternalLink, Terminal } from 'lucide-react';
import type { ConfigStatus } from '@/lib/config';

export function ConfigGuard({ status }: { status: ConfigStatus }) {
  const orgSlug = status.orgId || '<org>';
  const portalBase = `${status.baseUrl}/orgs/${orgSlug}/portal`;

  return (
    <main className="hd-guard-wrap">
      <section className="hd-card hd-guard">
        <header className="hd-guard-header">
          <div className="hd-brand">
            <span className="hd-brand-mark" aria-hidden="true">H</span>
            <div>
              <h1>Finish setting up Havendesk</h1>
              <p className="hd-muted">
                {status.missingRequired.length} required setting
                {status.missingRequired.length === 1 ? ' is' : 's are'} missing from <code>.env</code>.
              </p>
            </div>
          </div>
          <span className="hd-badge hd-badge-warn">
            <AlertTriangle size={14} aria-hidden="true" />
            Setup required
          </span>
        </header>

        <div className="hd-guard-quickstart">
          <p className="hd-guard-step-title">
            <Terminal size={15} aria-hidden="true" />
            Fastest path: seed every resource automatically
          </p>
          <p className="hd-muted">
            Copy <code>.env.example</code> to <code>.env</code>, set <code>LUMOAUTH_ORG_ID</code>{' '}
            and <code>LUMOAUTH_API_KEY</code>, then run <code>npm run seed</code> from{' '}
            <code>examples/apps/havendesk</code>. Paste the printed values into <code>.env</code>{' '}
            and restart <code>npm run dev</code>.
          </p>
        </div>

        <ul className="hd-checklist" aria-label="Configuration settings">
          {status.checks.map((item) => (
            <li
              key={item.name}
              className={`hd-check-row ${item.present ? 'is-ok' : item.required ? 'is-missing' : 'is-optional'}`}
            >
              <span className="hd-check-icon" aria-hidden="true">
                {item.present ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />}
              </span>
              <div className="hd-check-body">
                <div className="hd-check-top">
                  <code>{item.name}</code>
                  <span className="hd-pill">
                    {item.present ? 'Configured' : item.required ? 'Missing' : 'Optional'}
                  </span>
                </div>
                <p className="hd-muted">{item.description}</p>
              </div>
              <a
                href={item.portalHref}
                target="_blank"
                rel="noreferrer"
                className="hd-link-btn"
              >
                {item.portalLabel}
                <ExternalLink size={13} aria-hidden="true" />
              </a>
            </li>
          ))}
        </ul>

        <footer className="hd-guard-footer">
          <span>
            After seeding, create the under-$100 auto-approve rule for Haven (type{' '}
            <code>billing_refund</code>, action <code>write</code>):
          </span>
          <a
            href={`${portalBase}/agents/rules/auto-approve`}
            target="_blank"
            rel="noreferrer"
            className="hd-link-btn"
          >
            Auto-approve rules
            <ExternalLink size={13} aria-hidden="true" />
          </a>
        </footer>
      </section>
    </main>
  );
}
