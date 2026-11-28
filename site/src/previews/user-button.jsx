import { UserButton } from '@lumoauth/react';

export default function UserButtonDemo() {
  return (
    <header style={{ display: 'flex', alignItems: 'center', gap: 160 }}>
      <strong>Acme</strong>
      <UserButton showName />
    </header>
  );
}
