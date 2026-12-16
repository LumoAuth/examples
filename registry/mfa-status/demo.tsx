import * as React from 'react';

import { MfaStatus, fromAuthenticators } from '@/components/mfa-status';

// The answer of `GET /me/authenticators`, shortened.
const answer = {
  status: 'protected',
  default: 'passkey:31',
  authenticators: [
    { id: 'passkey:31', type: 'passkey', display_name: "Maya's MacBook", state: 'active', is_default: true, tier: 1, tier_label: 'Strongest', created_at: '2026-06-02T08:11:00Z', last_used_at: '2026-11-27T07:58:00Z' },
    { id: 'push:5', type: 'push', display_name: "Maya's iPhone", state: 'active', is_default: false, tier: 2, tier_label: 'Strong', created_at: '2026-06-02T08:15:00Z', last_used_at: '2026-11-20T16:02:00Z' },
    { id: 'totp:57', type: 'totp', display_name: 'Authenticator app', state: 'active', is_default: false, tier: 3, tier_label: 'Standard', created_at: '2026-03-14T10:00:00Z', last_used_at: null },
  ],
  recovery_codes: { remaining: 8, generated_at: '2026-06-02T08:16:00Z' },
  recommended_type: null,
};

export default function Demo() {
  return <MfaStatus data={fromAuthenticators(answer)} onManage={() => {}} />;
}

export function States() {
  const totp = answer.authenticators[2];
  return (
    <div className="grid w-full grid-cols-1 max-w-4xl items-start gap-4 md:grid-cols-2">
      <MfaStatus
        data={fromAuthenticators({ status: 'add_backup', authenticators: [{ ...totp, is_default: true }], recovery_codes: { remaining: 1 }, recommended_type: 'passkey' })}
        onManage={() => {}}
        onAdd={() => {}}
      />
      <MfaStatus data={fromAuthenticators({ status: 'at_risk', authenticators: [], recovery_codes: { remaining: null }, recommended_type: 'passkey' })} onAdd={() => {}} />
      <MfaStatus
        data={fromAuthenticators({ status: 'add_backup', authenticators: [{ ...totp, is_default: true, last_used_at: '2026-11-27T07:58:00Z' }, { ...answer.authenticators[1], state: 'pending', last_used_at: null }], recovery_codes: { remaining: null } })}
        onManage={() => {}}
      />
    </div>
  );
}
