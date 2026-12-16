import * as React from 'react';

import { KillSwitch, type KillSwitchAgent } from '@/components/kill-switch';

export default function Demo() {
  const [agent, setAgent] = React.useState<KillSwitchAgent>({ id: 'agt_91be20c4', name: 'Deploy agent', status: 'active' });
  const set = (status: KillSwitchAgent['status']) => async () => {
    await new Promise((resolve) => setTimeout(resolve, 700));
    setAgent((a) => ({ ...a, status, suspendedBy: status === 'suspended' ? 'you' : null, suspendedAt: status === 'suspended' ? new Date().toISOString() : null }));
  };
  return <KillSwitch agent={agent} onSuspend={set('suspended')} onResume={set('active')} />;
}

export function States() {
  return (
    <div className="grid w-full grid-cols-1 max-w-3xl items-start gap-4 md:grid-cols-2">
      <KillSwitch
        agent={{ id: 'a', name: 'Triage agent', status: 'suspended', suspendedBy: 'dana.whitfield@example.com', suspendedAt: '2026-11-27T03:14:00Z' }}
        onResume={() => {
          throw new Error('Your session ended. Sign in again to resume this agent.');
        }}
      />
      <KillSwitch agent={{ id: 'b', name: 'Nightly cleanup', status: 'revoked' }} />
      <KillSwitch agent={{ id: 'c', name: 'Invoice Copilot', status: 'active' }} canManage={false} />
    </div>
  );
}
