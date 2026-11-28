import { usePermission, useZanzibar, useAbac } from '@lumoauth/react';

function Row({ label, state }) {
  const text = state.isLoading ? 'checking…' : state.allowed ? 'allowed' : 'denied';
  return (
    <tr>
      <td style={{ paddingRight: 24 }}>
        <code>{label}</code>
      </td>
      <td>{text}</td>
    </tr>
  );
}

export default function AuthorizationHooksDemo() {
  const canEdit = usePermission('documents.edit');
  const canManageBilling = usePermission('billing.manage');
  const isViewer = useZanzibar({ object: 'document:q3-report', relation: 'viewer' });
  const mayRead = useAbac({ resourceType: 'document', action: 'read' });

  return (
    <table>
      <tbody>
        <Row label="usePermission('documents.edit')" state={canEdit} />
        <Row label="usePermission('billing.manage')" state={canManageBilling} />
        <Row label="useZanzibar({ …, relation: 'viewer' })" state={isViewer} />
        <Row label="useAbac({ …, action: 'read' })" state={mayRead} />
      </tbody>
    </table>
  );
}
