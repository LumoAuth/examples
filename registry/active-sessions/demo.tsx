import * as React from 'react';

import { ActiveSessions, fromTrustedDevice, fromUserSession } from '@/components/active-sessions';

// Rows of `GET /admin/users/{userId}/sessions`.
const rows = [
  { id: 1544, userEmail: 'maya.chen@example.com', ipAddress: '203.0.113.45', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36', createdAt: '2026-11-27T07:58:00Z', lastActivityAt: '2026-11-27T10:41:00Z', isActive: true },
  { id: 1502, userEmail: 'maya.chen@example.com', ipAddress: '198.51.100.12', userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Mobile/15E148 Safari/604.1', createdAt: '2026-11-24T18:20:00Z', lastActivityAt: '2026-11-26T21:07:00Z', isActive: true },
  { id: 1431, userEmail: 'maya.chen@example.com', ipAddress: '192.0.2.77', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:145.0) Gecko/20100101 Firefox/145.0', createdAt: '2026-11-19T09:02:00Z', lastActivityAt: '2026-11-19T09:40:00Z', isActive: true },
];

// A row of `GET /me/trusted-devices`.
const trusted = [
  { id: '0192a3f4-5b6c-7d8e-9f00-112233445566', label: 'Chrome on macOS', ip_address: '203.0.113.45', created_at: '2026-11-03T10:02:00Z', expires_at: '2026-12-03T10:02:00Z', last_used_at: '2026-11-27T07:58:00Z' },
];

const wait = () => new Promise((resolve) => setTimeout(resolve, 600));

export default function Demo() {
  const [sessions, setSessions] = React.useState(() => rows.map((row) => ({ ...fromUserSession(row), current: row.id === 1544 })));
  const [devices, setDevices] = React.useState(() => trusted.map(fromTrustedDevice));
  return (
    <ActiveSessions
      sessions={sessions}
      trustedDevices={devices}
      onEnd={async (id) => { await wait(); setSessions((list) => list.filter((s) => s.id !== id)); }}
      onEndAll={async () => { await wait(); setSessions([]); }}
      onForget={async (id) => { await wait(); setDevices((list) => list.filter((d) => d.id !== id)); }}
    />
  );
}

export function States() {
  return (
    <div className="grid w-full grid-cols-1 max-w-xl gap-6">
      <ActiveSessions
        sessions={[fromUserSession(rows[2])]}
        onEnd={() => Promise.reject(new Error('This session does not exist any more. Load the page again.'))}
      />
      <ActiveSessions sessions={[]} />
    </div>
  );
}
