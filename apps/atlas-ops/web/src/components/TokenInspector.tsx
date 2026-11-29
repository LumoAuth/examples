import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, CircleAlert, ShieldQuestion } from 'lucide-react';

type JsonRecord = Record<string, unknown>;

function decodeBase64Url(segment: string): JsonRecord | null {
  try {
    const padded = segment.replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    const text = new TextDecoder().decode(bytes);
    return JSON.parse(text) as JsonRecord;
  } catch {
    return null;
  }
}

export function decodeJwt(token: string): { header: JsonRecord; payload: JsonRecord } | null {
  const parts = token.trim().split('.');
  if (parts.length !== 3) return null;
  const header = decodeBase64Url(parts[0]);
  const payload = decodeBase64Url(parts[1]);
  return header && payload ? { header, payload } : null;
}

const formatEpoch = (val: unknown) =>
  typeof val === 'number' ? new Date(val * 1000).toLocaleString([], { dateStyle: 'medium', timeStyle: 'medium' }) : String(val);

const CLAIM_META: Array<{ key: string; label: string; note: string; format?: (v: unknown) => string }> = [
  { key: 'iss', label: 'Issuer', note: 'The LumoAuth organization that signed the token.' },
  { key: 'sub', label: 'Subject', note: 'The engineer or agent that this token represents.' },
  { key: 'aud', label: 'Audience', note: 'The API that may accept this token.', format: (v) => (Array.isArray(v) ? v.join(', ') : String(v)) },
  { key: 'scope', label: 'Scopes', note: 'Permissions granted by the token.' },
  { key: 'cnf', label: 'DPoP key binding', note: 'Thumbprint (jkt) of the sender key.', format: (v) => JSON.stringify(v) },
  { key: 'act', label: 'Actor chain', note: 'Delegated agent acting for the subject.', format: (v) => JSON.stringify(v) },
  { key: 'exp', label: 'Expires', note: 'The token is rejected after this time.', format: formatEpoch },
];

export function TokenInspector({ token }: { token: string }) {
  const decoded = useMemo(() => decodeJwt(token), [token]);
  const [rawOpen, setRawOpen] = useState(false);

  if (!decoded) {
    return (
      <div className="token-box" style={{ padding: '0.65rem', display: 'flex', gap: '0.45rem', alignItems: 'center' }}>
        <CircleAlert size={15} aria-hidden="true" />
        <span>Opaque token — inspect it with LumoAuth token introspection.</span>
      </div>
    );
  }

  const { header, payload } = decoded;
  return (
    <section className="token-box" aria-label="Decoded JWT">
      <header>
        <strong style={{ marginRight: 'auto' }}>Decoded JWT</strong>
        {typeof header.typ === 'string' && <span className="badge badge-neutral">{header.typ}</span>}
        {payload.cnf !== undefined && <span className="badge badge-ok">DPoP-bound</span>}
        <span className="badge badge-neutral">
          <ShieldQuestion size={12} aria-hidden="true" />
          Decoded in browser
        </span>
      </header>

      <dl>
        {CLAIM_META.filter((c) => payload[c.key] !== undefined).map((claim) => (
          <div className="token-row" key={claim.key}>
            <dt>
              {claim.label} <span className="muted">({claim.key})</span>
            </dt>
            <dd>{claim.format ? claim.format(payload[claim.key]) : String(payload[claim.key])}</dd>
            <div className="muted" style={{ fontSize: '0.74rem' }}>
              {claim.note}
            </div>
          </div>
        ))}
      </dl>

      <button
        type="button"
        className="btn btn-sm"
        style={{ width: '100%', borderRadius: 0, border: 'none', justifyContent: 'flex-start' }}
        onClick={() => setRawOpen((v) => !v)}
      >
        {rawOpen ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
        Header and full payload JSON
      </button>
      {rawOpen && <pre className="token-json">{JSON.stringify({ header, payload }, null, 2)}</pre>}
    </section>
  );
}
