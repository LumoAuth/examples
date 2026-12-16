import { AlertTriangle, ExternalLink } from 'lucide-react';
import type { ServiceHealth } from '../types';

interface ConfigCheckProps {
  lumoUrl: string;
  orgId: string;
  clientId: string;
  docHealth: ServiceHealth | null;
  crewHealth: ServiceHealth | null;
}

interface MissingItem {
  name: string;
  where: string;
  help: string;
  portalPath: string;
}

function portalLink(lumoUrl: string, orgId: string, portalPath: string): string {
  const base = (lumoUrl || 'https://app.lumoauth.dev').replace(/\/+$/, '');
  const slug = orgId || '<your-org>';
  return `${base}/orgs/${slug}/portal/${portalPath.replace(/^\/+/, '')}`;
}

export function ConfigCheck({
  lumoUrl,
  orgId,
  clientId,
  docHealth,
  crewHealth,
}: ConfigCheckProps) {
  const missing: MissingItem[] = [];

  if (!orgId) {
    missing.push({
      name: 'VITE_LUMOAUTH_ORG_ID / LUMOAUTH_ORG_ID',
      where: '.env',
      help: 'Your organization slug from the LumoAuth portal URL.',
      portalPath: 'dashboard',
    });
  }
  if (!clientId) {
    missing.push({
      name: 'VITE_LUMOAUTH_CLIENT_ID / LUMOAUTH_CLIENT_ID',
      where: '.env (printed by npm run seed)',
      help: 'Public OAuth application ("Northwind Research Desk") for analyst sign-in.',
      portalPath: 'applications',
    });
  }

  for (const key of docHealth?.missingEnv ?? []) {
    if (key === 'LUMOAUTH_ORG_ID' && !orgId) continue;
    missing.push({
      name: key,
      where: 'document-service (.env)',
      help:
        key.startsWith('DOCUMENT_SERVICE_CLIENT')
          ? 'Confidential client with token exchange enabled for minting RFC Transaction Tokens.'
          : 'Required by the Go Document Service to verify delegated tokens.',
      portalPath: 'applications',
    });
  }

  for (const key of crewHealth?.missingEnv ?? []) {
    if (key === 'LUMOAUTH_ORG_ID' && !orgId) continue;
    missing.push({
      name: key,
      where: 'crew (.env)',
      help: 'Registered agent credential created by `npm run seed`.',
      portalPath: 'agents',
    });
  }

  if (missing.length === 0) return null;

  return (
    <section className="config-banner" aria-label="First-run configuration check">
      <h2>
        <AlertTriangle size={18} aria-hidden="true" />
        Complete first-run configuration before running the crew
      </h2>
      <p className="muted" style={{ margin: 0 }}>
        Copy <code>.env.example</code> to <code>.env</code>, set <code>LUMOAUTH_ORG_ID</code> and{' '}
        <code>LUMOAUTH_API_KEY</code> (from{' '}
        <a href={portalLink(lumoUrl, orgId, 'settings/api-keys')} target="_blank" rel="noreferrer">
          API keys
        </a>
        ), then run <code>npm run seed</code> to populate the missing settings below.
      </p>

      <ul className="config-list">
        {missing.map((item) => (
          <li key={`${item.where}-${item.name}`} className="config-item">
            <div>
              <strong className="mono">{item.name}</strong>{' '}
              <span className="muted">({item.where})</span>
              <div className="muted">{item.help}</div>
            </div>
            <a
              href={portalLink(lumoUrl, orgId, item.portalPath)}
              target="_blank"
              rel="noreferrer"
              className="btn"
            >
              Open portal <ExternalLink size={14} aria-hidden="true" />
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
