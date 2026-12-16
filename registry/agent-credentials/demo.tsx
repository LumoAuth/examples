import * as React from 'react';

import { AgentCredentials, fromAgent, fromRotation, type AgentCredentialsData } from '@/components/agent-credentials';

// Two agents of `GET /admin/agents/{agentId}`, shortened.
const agent = fromAgent({ agentId: 'agt_91be20c4a7730e15', name: 'Ledger Agent', identityType: 'client_secret', credentialsRotatedAt: '2026-08-14T09:00:00Z' }) as AgentCredentialsData;
const cron = fromAgent({ agentId: 'agt_0c77d1aa52e8b946', name: 'Nightly report', identityType: 'api_key', credentialsRotatedAt: null, apiKeyExpiresAt: '2027-02-25T09:00:00Z' }) as AgentCredentialsData;

const wait = () => new Promise((resolve) => setTimeout(resolve, 600));

export default function Demo() {
  return (
    <AgentCredentials
      credentials={agent}
      onRotate={async () => {
        await wait();
        return fromRotation({ agentId: agent.agentId, clientSecret: 'example-secret-shown-once-3f9a' });
      }}
    />
  );
}

export function States() {
  return (
    <div className="grid w-full grid-cols-1 max-w-lg gap-4">
      <AgentCredentials
        credentials={cron}
        onRotate={() => Promise.reject(new Error('You do not have permission to change this agent.'))}
      />
      <AgentCredentials credentials={cron} />
    </div>
  );
}
