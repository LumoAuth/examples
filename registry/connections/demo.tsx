import * as React from 'react';

import { Connections, fromAgentConnection, type ConnectionData } from '@/components/connections';

// Two rows of `GET /agents/me/connections`, as the server sends them.
const rows = [
  { connection_id: 'conn_a1da02e769dbe458cd351533', name: 'GitHub (northwind-labs org)', provider: 'github', provider_label: 'GitHub', grant_mode: 'authorization_code', user_delegated: true, scopes: ['repo', 'read:user'] },
  { connection_id: 'conn_5c19b7f02e4d8a63c0f2719b', name: 'Northwind Google Drive', provider: 'google', provider_label: 'Google', grant_mode: 'authorization_code', user_delegated: true, scopes: ['drive.readonly'] },
];

const initial: ConnectionData[] = [
  { ...fromAgentConnection(rows[0]), linked: true, account: 'maya-chen', agents: ['Code Review Assistant', 'Research Summarizer Agent'] },
  { ...fromAgentConnection(rows[1]), linked: false, agents: ['Research Summarizer Agent'] },
];

export default function Demo() {
  const [connections, setConnections] = React.useState(initial);
  const set = (linked: boolean) => async (id: string) => {
    await new Promise((resolve) => setTimeout(resolve, 600));
    setConnections((list) => list.map((c) => (c.id === id ? { ...c, linked, account: linked ? 'maya.chen@example.com' : null } : c)));
  };
  return <Connections connections={connections} onLink={set(true)} onUnlink={set(false)} />;
}

export function States() {
  return (
    <div className="grid w-full grid-cols-1 max-w-lg gap-4">
      <Connections connections={[{ id: 'conn_slack', name: 'Northwind Slack', provider: 'slack', providerLabel: 'Slack', linked: true, account: '@maya', needsConsent: true, scopes: ['chat:write'] }]} />
      <Connections connections={[]} />
    </div>
  );
}
