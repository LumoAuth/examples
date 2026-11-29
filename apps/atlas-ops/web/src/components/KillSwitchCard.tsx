import { useState } from 'react';
import { OctagonX, Play } from 'lucide-react';

interface KillSwitchCardProps {
  title: string;
  confirmPhrase: string;
  status: 'active' | 'suspended' | 'revoked';
  busy?: boolean;
  onSuspend: () => Promise<void>;
  onResume?: () => Promise<void>;
}

const STOPS = [
  'LumoAuth revokes every active token issued to the agent, including 15-minute DPoP tokens.',
  'Pending CIBA and push approval prompts for the agent are closed.',
  'LumoAuth pushes a CAEP session-revoked event to the Go remediation service within seconds.',
];

export function KillSwitchCard({ title, confirmPhrase, status, busy = false, onSuspend, onResume }: KillSwitchCardProps) {
  const [confirming, setConfirming] = useState(false);
  const [typed, setTyped] = useState('');
  const matches = typed.trim() === confirmPhrase;

  const handleConfirm = async () => {
    await onSuspend();
    setConfirming(false);
    setTyped('');
  };

  return (
    <div style={{ marginTop: '0.85rem', paddingTop: '0.85rem', borderTop: '1px solid var(--border)' }}>
      {status === 'active' && !confirming && (
        <button type="button" className="btn btn-danger btn-sm" disabled={busy} onClick={() => setConfirming(true)}>
          <OctagonX size={15} aria-hidden="true" />
          Suspend {title}
        </button>
      )}

      {status === 'active' && confirming && (
        <div className="danger-box">
          <strong>Suspending {title} takes effect at once:</strong>
          <ul style={{ margin: '0.45rem 0 0.75rem', paddingLeft: '1.2rem' }}>
            {STOPS.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <label style={{ display: 'block', fontSize: '0.82rem' }}>
            Type <code>{confirmPhrase}</code> to confirm
            <input
              className="input"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              autoComplete="off"
              placeholder={confirmPhrase}
            />
          </label>
          <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.65rem' }}>
            <button type="button" className="btn btn-danger btn-sm" disabled={!matches || busy} onClick={handleConfirm}>
              <OctagonX size={14} aria-hidden="true" />
              {busy ? 'Suspending...' : 'Suspend now'}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy}
              onClick={() => {
                setConfirming(false);
                setTyped('');
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {status === 'suspended' && onResume && (
        <button type="button" className="btn btn-sm" disabled={busy} onClick={onResume}>
          <Play size={14} aria-hidden="true" />
          {busy ? 'Resuming...' : `Resume ${title}`}
        </button>
      )}
    </div>
  );
}
