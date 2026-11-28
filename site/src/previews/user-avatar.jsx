import { UserAvatar } from '@lumoauth/react';

export default function UserAvatarDemo() {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
      <UserAvatar size={24} />
      <UserAvatar />
      <UserAvatar size={48} />
      <UserAvatar size={48} shape="square" />
    </div>
  );
}
