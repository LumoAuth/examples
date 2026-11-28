import * as React from 'react';

import { Connections, fromAgentConnection, type ConnectionData } from '@/components/connections';

// Two rows of `GET /agents/me/connections`, as the server sends them.
const rows = [
  { connection_id: 'conn_github_prod', name: 'GitHub (northwind-labs org)', provider: 'github', provider_label: 'GitHub', grant_mode: 'user', scopes: ['repo', 'read:user'] },
  { connection_id: 'conn_gdrive', name: 'Northwind Google Drive', provider: 'google', provider_label: 'Google', grant_mode: 'user', scopes: ['drive.readonly'] },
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
    <div className="grid w-full max-w-lg gap-4">
      <Connections connections={[{ id: 'conn_slack', name: 'Northwind Slack', provider: 'slack', providerLabel: 'Slack', linked: true, account: '@maya', needsConsent: true, scopes: ['chat:write'] }]} />
      <Connections connections={[]} />
    </div>
  );
}
