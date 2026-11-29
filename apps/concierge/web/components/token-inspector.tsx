'use client';

import * as React from 'react';
import { ChevronRight, CircleAlert, Clock, ShieldCheck, ShieldQuestion } from 'lucide-react';

type Json = Record<string, unknown>;

function decodeBase64Url(part: string): Json | null {
  try {
    const normalized = part.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    const json = new TextDecoder().decode(bytes);
    return JSON.parse(json) as Json;
  } catch {
    return null;
  }
}

/** Decodes JWT header and payload for display. Signatures are always verified server-side. */
export function decodeToken(token: string): { header: Json; payload: Json } | null {
  const parts = token.trim().split('.');
  if (parts.length !== 3) return null;
  const header = decodeBase64Url(parts[0]);
  const payload = decodeBase64Url(parts[1]);
  return header && payload ? { header, payload } : null;
}

const formatTime = (value: unknown) =>
  typeof value === 'number'
    ? new Date(value * 1000).toLocaleString([], { dateStyle: 'medium', timeStyle: 'medium' })
    : String(value);

const formatList = (value: unknown) => (Array.isArray(value) ? value.join(', ') : String(value));

const formatActorChain = (value: unknown): string => {
  const chain: string[] = [];
  let cursor = value as { sub?: unknown; act?: unknown } | null | undefined;
  while (cursor && typeof cursor === 'object') {
    if (cursor.sub) chain.push(String(cursor.sub));
    cursor = cursor.act as { sub?: unknown; act?: unknown } | undefined;
  }
  return chain.join(' <- ');
};

const CLAIMS: Array<{
  key: string;
  label: string;
  text: (payload: Json) => string;
  format?: (value: unknown) => string;
}> = [
  { key: 'iss', label: 'Issuer', text: () => 'The LumoAuth organization that issued this token.' },
  {
    key: 'sub',
    label: 'Subject',
    text: (p) => (p.act ? 'The person whom Concierge is acting for.' : 'Who the token is about.'),
  },
  {
    key: 'act',
    label: 'Actor',
    text: () => 'Concierge acting for the person in an RFC 8693 delegated token.',
    format: formatActorChain,
  },
  {
    key: 'aud',
    label: 'Audience',
    text: () => 'The Travel MCP server or API that may accept this token.',
    format: formatList,
  },
  {
    key: 'scope',
    label: 'Scopes',
    text: () => 'Permissions carried by this token.',
    format: (v) => String(v).split(' ').join(', '),
  },
  { key: 'client_id', label: 'Client', text: () => 'The application or agent that requested the token.' },
  { key: 'exp', label: 'Expires', text: () => 'The token is refused after this time.', format: formatTime },
  { key: 'iat', label: 'Issued', text: () => 'When LumoAuth issued the token.', format: formatTime },
];

export interface TokenInspectorProps {
  token: string;
  verified?: boolean;
  title?: string;
}

export function TokenInspector({ token, verified, title = 'Decoded JWT' }: TokenInspectorProps) {
  const decoded = React.useMemo(() => decodeToken(token), [token]);
  const [rawOpen, setRawOpen] = React.useState(false);
  const [now, setNow] = React.useState<number | null>(null);

  React.useEffect(() => {
    setNow(Math.floor(Date.now() / 1000));
    const timer = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);

  if (!decoded) {
    return (
      <div className="cg-token-empty">
        <CircleAlert size={15} aria-hidden="true" />
        <span>This token is opaque; check it through LumoAuth token introspection.</span>
      </div>
    );
  }

  const { header, payload } = decoded;
  const exp = typeof payload.exp === 'number' ? payload.exp : null;
  const left = exp !== null && now !== null ? exp - now : null;
  const expired = left !== null && left <= 0;
  const VerifiedIcon = verified ? ShieldCheck : ShieldQuestion;

  return (
    <section className="cg-token" aria-label={title}>
      <header className="cg-token-head">
        <strong>{title}</strong>
        <div className="cg-token-badges">
          {Boolean(header.typ) && <span className="cg-pill cg-mono">{String(header.typ)}</span>}
          {Boolean(payload.act) && <span className="cg-pill cg-pill-accent">Delegated</span>}
          <span className={`cg-pill ${verified ? 'cg-pill-ok' : ''}`}>
            <VerifiedIcon size={12} aria-hidden="true" />
            {verified ? 'Verified' : 'Decoded locally'}
          </span>
        </div>
      </header>

      <dl className="cg-token-claims">
        {CLAIMS.filter((c) => payload[c.key] !== undefined).map((c) => (
          <div key={c.key} className="cg-token-row">
            <dt>
              <span>{c.label}</span>
              <code className="cg-muted">{c.key}</code>
            </dt>
            <dd>
              <div
                className={`cg-mono cg-break ${c.key === 'exp' && expired ? 'cg-text-danger' : ''}`}
                suppressHydrationWarning
              >
                {c.format ? c.format(payload[c.key]) : String(payload[c.key])}
              </div>
              <p className="cg-muted cg-small">{c.text(payload)}</p>
            </dd>
          </div>
        ))}
      </dl>

      <div className="cg-token-exp">
        <Clock size={13} aria-hidden="true" />
        {exp === null ? (
          <span>No expiry claim.</span>
        ) : left === null ? (
          <span>Checking expiry...</span>
        ) : expired ? (
          <span className="cg-text-danger">Expired</span>
        ) : (
          <span>
            Valid for {left >= 3600 ? `${Math.floor(left / 3600)}h ` : ''}
            {Math.floor((left % 3600) / 60)}m {left % 60}s
          </span>
        )}
      </div>

      <button
        type="button"
        className="cg-token-raw-toggle"
        aria-expanded={rawOpen}
        onClick={() => setRawOpen((v) => !v)}
      >
        <ChevronRight size={14} className={rawOpen ? 'cg-rot-90' : ''} aria-hidden="true" />
        Header and payload JSON
      </button>

      {rawOpen && (
        <pre className="cg-code-pre">{JSON.stringify({ header, payload }, null, 2)}</pre>
      )}
    </section>
  );
}
