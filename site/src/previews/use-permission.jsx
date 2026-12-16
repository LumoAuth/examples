import { usePermission, useUser, useZanzibar, useAbac } from '@lumoauth/react';

function Row({ label, state }) {
  const text = state.isLoading ? 'checking…' : state.allowed ? 'allowed' : 'denied';
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: 24 }}>
      <dt>
        <code>{label}</code>
      </dt>
      <dd style={{ margin: 0 }}>{text}</dd>
    </div>
  );
}

export default function AuthorizationHooksDemo() {
  const user = useUser();
  const canEdit = usePermission('documents.edit');
  const canManageBilling = usePermission('billing.manage');
  const isViewer = useZanzibar({ object: 'document:q3-report', relation: 'viewer', subject: `user:${user?.id}` });
  const mayRead = useAbac({ resourceType: 'document', action: 'read' });

  return (
    <dl style={{ display: 'grid', gap: 12, margin: 0 }}>
      <Row label="usePermission('documents.edit')" state={canEdit} />
      <Row label="usePermission('billing.manage')" state={canManageBilling} />
      <Row label="useZanzibar({ relation: 'viewer', … })" state={isViewer} />
      <Row label="useAbac({ action: 'read', … })" state={mayRead} />
    </dl>
  );
}
