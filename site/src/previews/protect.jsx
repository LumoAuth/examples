import { Protect } from '@lumoauth/react';

export default function ProtectDemo() {
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <Protect permission="documents.edit" fallback={<span>You can read this document.</span>}>
        <button type="button" className="button button--primary button--sm">Edit document</button>
      </Protect>

      <Protect permission="billing.manage" fallback={<span>Ask an admin to change the plan.</span>}>
        <button type="button" className="button button--primary button--sm">Change plan</button>
      </Protect>

      <Protect
        zanzibar={{ object: 'document:q3-report', relation: 'viewer' }}
        fallback={<span>This report is not shared with you.</span>}
      >
        <a href="#q3-report">Open the Q3 report</a>
      </Protect>

      <Protect abac={{ resourceType: 'document', action: 'read' }} fallback={<span>No document for you.</span>}>
        <span>Your policies let you read documents.</span>
      </Protect>
    </div>
  );
}
