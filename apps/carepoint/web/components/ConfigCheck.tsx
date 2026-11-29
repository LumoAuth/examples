import * as React from 'react';
import { AlertTriangle, CheckCircle2, ExternalLink, Terminal } from 'lucide-react';
import type { ConfigStatus } from '@/lib/config';

export function ConfigCheck({ status }: { status: ConfigStatus }) {
  const orgSlug = status.orgId || '<org>';
  const portalBase = `${status.baseUrl}/orgs/${orgSlug}/portal`;

  return (
    <main className="cp-guard-wrap">
      <section className="cp-card">
        <div className="cp-row">
          <div className="cp-brand">
            <span className="cp-brand-mark" aria-hidden="true">
              C
            </span>
            <div>
              <h1>Finish configuring Carepoint</h1>
              <p className="cp-muted cp-small" style={{ margin: '4px 0 0' }}>
                {status.missingRequired.length} required setting
                {status.missingRequired.length === 1 ? ' is' : 's are'} missing from{' '}
                <code>.env</code>.
              </p>
            </div>
          </div>
          <span className="cp-pill cp-pill-warn">
            <AlertTriangle size={13} aria-hidden="true" />
            Setup required
          </span>
        </div>

        <div
          className="cp-attr-box"
          style={{ marginTop: 16, background: '#f0fdfa', borderColor: '#99f6e4' }}
        >
          <p className="cp-inline" style={{ margin: 0, fontWeight: 600, fontSize: 13 }}>
            <Terminal size={14} aria-hidden="true" />
            Quickest path: seed every LumoAuth resource in one command
          </p>
          <p className="cp-muted cp-small" style={{ margin: '6px 0 0' }}>
            Copy <code>.env.example</code> to <code>.env</code>, set <code>LUMOAUTH_ORG_ID</code>{' '}
            and <code>LUMOAUTH_API_KEY</code> (ideally in an EU region organization at{' '}
            <code>https://eu.app.lumoauth.dev</code>), then run <code>npm run seed</code> from{' '}
            <code>examples/apps/carepoint</code>. Paste the printed values into <code>.env</code>{' '}
            and restart <code>npm run dev</code>.
          </p>
        </div>

        <ul className="cp-checklist" aria-label="Carepoint environment checklist">
          {status.checks.map((item) => (
            <li
              key={item.name}
              className={`cp-check-row ${!item.present && item.required ? 'is-missing' : ''}`}
            >
              <div style={{ flex: '1 1 360px' }}>
                <div className="cp-inline">
                  {item.present ? (
                    <CheckCircle2 size={15} color="#15803d" aria-hidden="true" />
                  ) : (
                    <AlertTriangle
                      size={15}
                      color={item.required ? '#b91c1c' : '#b45309'}
                      aria-hidden="true"
                    />
                  )}
                  <code style={{ fontWeight: 600, fontSize: 13 }}>{item.name}</code>
                  <span
                    className={`cp-pill ${
                      item.present
                        ? 'cp-pill-ok'
                        : item.required
                          ? 'cp-pill-danger'
                          : 'cp-pill-warn'
                    }`}
                  >
                    {item.present ? 'Configured' : item.required ? 'Missing' : 'Optional'}
                  </span>
                </div>
                <p className="cp-muted cp-small" style={{ margin: '4px 0 0' }}>
                  {item.description}
                </p>
              </div>
              <a
                href={item.portalHref}
                target="_blank"
                rel="noreferrer"
                className="cp-btn"
              >
                {item.portalLabel}
                <ExternalLink size={13} aria-hidden="true" />
              </a>
            </li>
          ))}
        </ul>

        <div className="cp-row" style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid var(--border)' }}>
          <span className="cp-muted cp-small">
            EU data residency &amp; GDPR subject requests live in your organization portal:
          </span>
          <div className="cp-inline">
            <a
              href={`${portalBase}/abac/policies`}
              target="_blank"
              rel="noreferrer"
              className="cp-btn"
            >
              ABAC policies <ExternalLink size={12} aria-hidden="true" />
            </a>
            <a
              href={`${portalBase}/gdpr/dsr`}
              target="_blank"
              rel="noreferrer"
              className="cp-btn"
            >
              GDPR Subject Requests <ExternalLink size={12} aria-hidden="true" />
            </a>
          </div>
        </div>
      </section>
    </main>
  );
}
