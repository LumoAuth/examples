import * as React from 'react';

import { OrganizationMembers, fromInvitations, fromMember, fromRole } from '@/components/organization-members';

// Rows of `GET /admin/organizations/{id}/roles`, `/members` and `/invitations`.
const roles = [
  { id: 901, slug: 'owner', name: 'Owner', isDefault: false, isOwner: true, isSystem: true },
  { id: 902, slug: 'admin', name: 'Admin', isDefault: false, isOwner: false, isSystem: true },
  { id: 903, slug: 'member', name: 'Member', isDefault: true, isOwner: false, isSystem: true },
].map(fromRole);

const members = [
  { id: 41, user: { id: 'u-maya', email: 'maya.chen@example.com', name: 'Maya Chen' }, role: { id: 901, slug: 'owner', name: 'Owner' }, status: 'active', joinedAt: '2026-03-02T09:00:00Z' },
  { id: 42, user: { id: 'u-omar', email: 'omar.haddad@example.com', name: 'Omar Haddad' }, role: { id: 902, slug: 'admin', name: 'Admin' }, status: 'active', joinedAt: '2026-04-11T09:00:00Z' },
  { id: 43, user: { id: 'u-lena', email: 'lena.fischer@example.com', name: 'Lena Fischer' }, role: { id: 903, slug: 'member', name: 'Member' }, status: 'suspended', joinedAt: '2026-05-20T09:00:00Z' },
].map(fromMember);

const invitations = fromInvitations(
  [
    { id: 71, email: 'sam.okafor@example.com', role: { id: 903, slug: 'member' }, status: 'pending', expiresAt: '2026-12-04T09:00:00Z' },
    { id: 70, email: 'sam.okafor@example.com', role: { id: 903, slug: 'member' }, status: 'revoked', expiresAt: '2026-12-01T09:00:00Z' },
  ],
  roles,
);

const wait = () => new Promise((resolve) => setTimeout(resolve, 600));

export default function Demo() {
  const [people, setPeople] = React.useState(members);
  const [waiting, setWaiting] = React.useState(invitations);
  return (
    <OrganizationMembers
      members={people}
      roles={roles}
      invitations={waiting}
      currentUserId="u-maya"
      onInvite={async (email, roleId) => {
        await wait();
        if (people.some((p) => p.email === email)) throw new Error('This person is a member already.');
        setWaiting((list) => [{ id: `new-${email}`, email, roleName: roles.find((r) => r.id === roleId)?.name, expiresAt: '2026-12-04T09:00:00Z' }, ...list.filter((i) => i.email !== email)]);
      }}
      onChangeRole={async (userId, roleId) => { await wait(); setPeople((list) => list.map((p) => (p.userId === userId ? { ...p, roleId } : p))); }}
      onRemove={async (userId) => { await wait(); setPeople((list) => list.filter((p) => p.userId !== userId)); }}
      onResend={wait as () => Promise<void>}
      onRevoke={async (id) => { await wait(); setWaiting((list) => list.filter((i) => i.id !== id)); }}
    />
  );
}

export function States() {
  return <OrganizationMembers members={members} roles={roles} invitations={invitations} currentUserId="u-lena" canManage={false} />;
}
