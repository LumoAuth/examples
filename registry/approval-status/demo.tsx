import * as React from 'react';

import { ApprovalStatus, type ApprovalStatusValue } from '@/components/approval-status';

const action = 'Wire 4,500.00 USD to Hartwell Supplies';

export default function Demo() {
  const [status, setStatus] = React.useState<ApprovalStatusValue>('pending');
  const expiresAt = React.useMemo(() => new Date(Date.now() + 118_000).toISOString(), []);
  // The preview answers by itself after a few seconds, as a person would.
  React.useEffect(() => {
    const timer = setTimeout(() => setStatus('approved'), 6000);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div className="grid w-full grid-cols-1 max-w-lg gap-3 text-sm">
      <p className="w-fit max-w-[85%] justify-self-end rounded-2xl bg-primary px-3 py-2 text-primary-foreground">
        Pay the Hartwell invoice from the operations account.
      </p>
      <p className="w-fit max-w-[85%] rounded-2xl bg-muted px-3 py-2">
        The invoice is 4,500.00 USD. A wire of this size needs the approval of the treasurer. I asked for it.
      </p>
      <ApprovalStatus
        status={status}
        action={action}
        approver="Dana Whitfield"
        channel="phone"
        impact="high"
        expiresAt={expiresAt}
        respondedAt={status === 'approved' ? new Date().toISOString() : null}
        onCancel={() => setStatus('expired')}
      />
    </div>
  );
}

export function States() {
  return (
    <div className="grid w-full grid-cols-1 max-w-lg gap-3">
      <ApprovalStatus status="pending" action={action} approver="Dana Whitfield" channel="chat" impact="high" />
      <ApprovalStatus status="approved" action={action} approver="Dana Whitfield" respondedAt="2026-11-27T10:42:00Z" />
      <ApprovalStatus status="denied" action={action} approver="Dana Whitfield" />
      <ApprovalStatus status="expired" action={action} approver="Dana Whitfield" />
      <ApprovalStatus status="not_delivered" action={action} approver="Dana Whitfield" />
    </div>
  );
}
