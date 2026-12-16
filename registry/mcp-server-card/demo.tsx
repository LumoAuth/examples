import * as React from 'react';

import { McpServerCard, fromProtectedResourceMetadata, type McpConnectionState } from '@/components/mcp-server-card';

// The document at /.well-known/oauth-protected-resource of the server (RFC 9728).
const metadata = {
  resource: 'https://mcp.acme.example/invoices',
  resource_name: 'Invoices',
  authorization_servers: ['https://app.lumoauth.dev/orgs/acme-corp/api/v1'],
  scopes_supported: ['mcp:read', 'mcp:write', 'invoices:refund'],
  bearer_methods_supported: ['header'],
};

const server = fromProtectedResourceMetadata(metadata);

export default function Demo() {
  const [state, setState] = React.useState<McpConnectionState>('disconnected');
  const connect = () => {
    setState('connecting');
    setTimeout(() => setState('connected'), 1500);
  };
  return (
    <McpServerCard
      server={server}
      state={state}
      grantedScopes={state === 'connected' ? ['mcp:read'] : []}
      onConnect={connect}
      onDisconnect={() => setState('disconnected')}
    />
  );
}

export function States() {
  return (
    <div className="grid w-full grid-cols-1 max-w-3xl items-start gap-4 md:grid-cols-2">
      <McpServerCard server={server} state="needs_scope" grantedScopes={['mcp:read']} missingScopes={['invoices:refund']} />
      <McpServerCard
        server={{ ...server, name: 'Issues', resource: 'https://mcp.acme.example/issues', scopes: ['mcp:read', 'mcp:write'], dpopRequired: true }}
        state="connecting"
      />
    </div>
  );
}
