'use client';

import * as React from 'react';
import { MailPlus, RotateCw, UserMinus, X } from 'lucide-react';

import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { cn } from '@/lib/utils';

export interface OrganizationRole {
  id: string;
  name: string;
  /** The role of the owner of the organization. The control does not offer it. */
  isOwner?: boolean;
  /** The role that a new member gets when nobody chooses one. */
  isDefault?: boolean;
}

export interface OrganizationMember {
  /** The ID of the person. The API addresses a member by it. */
  userId: string;
  email: string;
  name?: string | null;
  roleId?: string | null;
  roleName?: string | null;
  status?: 'active' | 'suspended';
  joinedAt?: string | null;
}

export interface OrganizationInvitation {
  id: string;
  email: string;
  roleName?: string | null;
  expiresAt?: string | null;
}

/** Maps a row of `GET /admin/organizations/{id}/members`. */
export function fromMember(row: Record<string, any>): OrganizationMember {
  return {
    userId: String(row.user?.id),
    email: row.user?.email ?? '',
    name: row.user?.name ?? null,
    roleId: row.role?.id != null ? String(row.role.id) : null,
    roleName: row.role?.name ?? null,
    status: row.status === 'suspended' ? 'suspended' : 'active',
    joinedAt: row.joinedAt ?? null,
  };
}

/** Maps a row of `GET /admin/organizations/{id}/roles`. */
export function fromRole(row: Record<string, any>): OrganizationRole {
  return { id: String(row.id), name: row.name, isOwner: Boolean(row.isOwner), isDefault: Boolean(row.isDefault) };
}

/**
 * Maps the rows of `GET /admin/organizations/{id}/invitations`. The list also
 * holds revoked and accepted invitations: only the waiting ones stay.
 */
export function fromInvitations(rows: Array<Record<string, any>>, roles: OrganizationRole[] = []): OrganizationInvitation[] {
  return rows.filter((row) => row.status === 'pending').map((row) => ({
    id: String(row.id),
    email: row.email,
    roleName: roles.find((r) => r.id === String(row.role?.id))?.name ?? row.role?.name ?? row.role?.slug ?? null,
    expiresAt: row.expiresAt ?? null,
  }));
}

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' });

function initials(member: OrganizationMember) {
  const words = (member.name || member.email).split(/[\s@._-]+/).filter(Boolean);
  return ((words[0]?.[0] ?? '') + (member.name ? (words[1]?.[0] ?? '') : '')).toUpperCase();
}

export interface OrganizationMembersProps {
  members: OrganizationMember[];
  roles: OrganizationRole[];
  invitations?: OrganizationInvitation[];
  /** The signed-in person. Nobody can change or remove themselves here. */
  currentUserId?: string;
  /** False for a person who may only see the list. */
  canManage?: boolean;
  /** Each callback may throw an Error: its message appears where the person clicked. */
  onInvite?: (email: string, roleId: string) => void | Promise<void>;
  onChangeRole?: (userId: string, roleId: string) => void | Promise<void>;
  onRemove?: (userId: string) => void | Promise<void>;
  onResend?: (invitationId: string) => void | Promise<void>;
  onRevoke?: (invitationId: string) => void | Promise<void>;
  className?: string;
}

export function OrganizationMembers({
  members, roles, invitations = [], currentUserId, canManage = true,
  onInvite, onChangeRole, onRemove, onResend, onRevoke, className,
}: OrganizationMembersProps) {
  const offered = roles.filter((r) => !r.isOwner);
  const first = (offered.find((r) => r.isDefault) ?? offered[0])?.id ?? '';
  const [email, setEmail] = React.useState('');
  const [roleId, setRoleId] = React.useState(first);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [problem, setProblem] = React.useState<{ key: string; text: string } | null>(null);
  const [removing, setRemoving] = React.useState<string | null>(null);
  // After a confirmation closes, focus goes back to the button that opened it.
  const [refocus, setRefocus] = React.useState<string | null>(null);
  const [said, setSaid] = React.useState('');
  const id = React.useId();

  const run = async (key: string, work: () => void | Promise<void>, done: string) => {
    setBusy(key);
    setProblem(null);
    try {
      await work();
      setSaid(done);
      return true;
    } catch (error) {
      setProblem({ key, text: error instanceof Error && error.message ? error.message : 'The change was not saved. Try again.' });
      return false;
    } finally {
      setBusy(null);
    }
  };
  const alert = (key: string) =>
    problem?.key === key && <p role="alert" className="basis-full text-red-700 dark:text-red-400">{problem.text}</p>;

  return (
    <div className={cn('grid w-full grid-cols-1 max-w-2xl gap-6 text-sm', className)}>
      {canManage && onInvite && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={async (event) => {
            event.preventDefault();
            const to = email.trim();
            if (await run('invite', () => onInvite(to, roleId || first), `Invitation sent to ${to}.`)) setEmail('');
          }}
        >
          <div className="grid min-w-0 flex-1 basis-56 gap-1.5">
            <label htmlFor={`${id}-email`} className="font-medium">Invite by email</label>
            <Input id={`${id}-email`} type="email" required value={email} placeholder="name@example.com" autoComplete="off" onChange={(event) => setEmail(event.target.value)} />
          </div>
          <NativeSelect aria-label="Role of the new member" value={roleId || first} onChange={(event) => setRoleId(event.target.value)}>
            {offered.map((r) => <NativeSelectOption key={r.id} value={r.id}>{r.name}</NativeSelectOption>)}
          </NativeSelect>
          <Button type="submit" disabled={busy === 'invite' || !email.trim()}>
            <MailPlus aria-hidden="true" />
            {busy === 'invite' ? 'Sending…' : 'Invite'}
          </Button>
          {alert('invite')}
        </form>
      )}
      <p role="status" className="sr-only">{said}</p>

      <section aria-labelledby={`${id}-members`} className="grid gap-2">
        <h3 id={`${id}-members`} className="font-medium">Members</h3>
        <ul className="divide-y rounded-lg border">
          {members.map((m) => {
            const me = m.userId === currentUserId;
            const owner = roles.some((r) => r.isOwner && r.id === m.roleId);
            const editable = canManage && !me && !owner;
            const who = m.name || m.email;
            return (
              <li key={m.userId} className="flex flex-wrap items-center gap-3 p-3">
                <Avatar className="size-8" aria-hidden="true"><AvatarFallback className="text-xs text-foreground">{initials(m)}</AvatarFallback></Avatar>
                <div className="grid min-w-0 flex-1 basis-40">
                  <p className="flex flex-wrap items-center gap-2 font-medium">
                    <span className="min-w-0 break-words">{who}</span>
                    {me && <Badge variant="secondary">You</Badge>}
                    {m.status === 'suspended' && (
                      <Badge className="border-transparent bg-amber-500/15 text-amber-800 dark:text-amber-400">Suspended</Badge>
                    )}
                  </p>
                  {m.name && <p className="break-all text-muted-foreground">{m.email}</p>}
                </div>
                {removing === m.userId ? (
                  <div key="confirm" className="flex items-center gap-2" role="group" aria-label={`Remove ${who}`}>
                    <Button size="sm" variant="ghost" autoFocus onClick={() => { setRefocus(m.userId); setRemoving(null); }}>Cancel</Button>
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={busy === m.userId}
                      onClick={async () => {
                        await run(m.userId, () => onRemove?.(m.userId), `${who} was removed.`);
                        setRemoving(null);
                      }}
                    >
                      Remove
                    </Button>
                  </div>
                ) : (
                  <div key="actions" className="flex items-center gap-1">
                    {editable && onChangeRole ? (
                      <NativeSelect
                        size="sm"
                        aria-label={`Role of ${who}`}
                        value={m.roleId ?? ''}
                        disabled={busy === m.userId}
                        onChange={(event) => {
                          const next = event.target.value;
                          void run(m.userId, () => onChangeRole(m.userId, next), `The role of ${who} was changed.`);
                        }}
                      >
                        {!offered.some((r) => r.id === m.roleId) && <NativeSelectOption value={m.roleId ?? ''} disabled>{m.roleName ?? 'No role'}</NativeSelectOption>}
                        {offered.map((r) => <NativeSelectOption key={r.id} value={r.id}>{r.name}</NativeSelectOption>)}
                      </NativeSelect>
                    ) : (
                      <span className="text-muted-foreground">{m.roleName ?? 'No role'}</span>
                    )}
                    {editable && onRemove && (
                      <Button size="icon" variant="ghost" aria-label={`Remove ${who}`} autoFocus={refocus === m.userId} onClick={() => setRemoving(m.userId)}>
                        <UserMinus aria-hidden="true" />
                      </Button>
                    )}
                  </div>
                )}
                {alert(m.userId)}
              </li>
            );
          })}
        </ul>
      </section>

      {invitations.length > 0 && (
        <section aria-labelledby={`${id}-invitations`} className="grid gap-2">
          <h3 id={`${id}-invitations`} className="font-medium">Waiting invitations</h3>
          <ul className="divide-y rounded-lg border border-dashed">
            {invitations.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center gap-3 p-3">
                <div className="grid min-w-0 flex-1 basis-40">
                  <p className="break-all font-medium">{i.email}</p>
                  <p className="text-muted-foreground" suppressHydrationWarning>
                    {[i.roleName, i.expiresAt && `expires ${day(i.expiresAt)}`].filter(Boolean).join(' · ')}
                  </p>
                </div>
                {canManage && (
                  <div className="flex items-center gap-1">
                    {onResend && (
                      <Button size="sm" variant="ghost" disabled={busy === `i${i.id}`} onClick={() => void run(`i${i.id}`, () => onResend(i.id), `Invitation sent again to ${i.email}.`)}>
                        <RotateCw aria-hidden="true" />
                        Send again<span className="sr-only"> to {i.email}</span>
                      </Button>
                    )}
                    {onRevoke && (
                      <Button size="icon" variant="ghost" aria-label={`Cancel the invitation of ${i.email}`} disabled={busy === `i${i.id}`} onClick={() => void run(`i${i.id}`, () => onRevoke(i.id), `The invitation of ${i.email} was cancelled.`)}>
                        <X aria-hidden="true" />
                      </Button>
                    )}
                  </div>
                )}
                {alert(`i${i.id}`)}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
