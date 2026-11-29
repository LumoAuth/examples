'use client';

import * as React from 'react';
import type { CustomerOrganization } from '@/lib/types';

export interface OrganizationSwitcherProps {
  organizations: CustomerOrganization[];
  /** The slug of the customer organization active in the current JWT session. */
  current: string;
  /** Starts sign-in again for another customer organization (`?organization=<slug>`). */
  onSwitch: (slug: string) => void;
  /** Pending invitations awaiting this user's response. */
  pendingInvitations?: number;
  /** Builds the LumoAuth Customer Admin Portal URL for an organization. */
  portalHref?: (slug: string) => string;
  /** Roles allowed to open the customer self-service admin portal. */
  adminRoles?: string[];
}

function OrgAvatar({ name }: { name: string }) {
  const initials = name
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word[0] ?? '')
    .join('')
    .toUpperCase();
  return <span className="org-avatar" aria-hidden="true">{initials || 'CT'}</span>;
}

/**
 * Customer organization switcher modeled on the LumoAuth registry pattern
 * (`registry/organization-switcher/organization-switcher.tsx`).
 */
export function OrganizationSwitcher({
  organizations,
  current,
  onSwitch,
  pendingInvitations = 0,
  portalHref,
  adminRoles = ['owner', 'admin'],
}: OrganizationSwitcherProps) {
  const [open, setOpen] = React.useState(false);
  const containerRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    function handleOutsideClick(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  const active = organizations.find((org) => org.slug === current) ?? organizations[0];
  if (!active) return null;

  const administers = Boolean(active.role && adminRoles.includes(active.role.toLowerCase()));

  // Single organization with no pending invitations and no admin portal: render a plain badge.
  if (organizations.length === 1 && pendingInvitations === 0 && !(portalHref && administers)) {
    return (
      <div className="org-static">
        <OrgAvatar name={active.name} />
        <span>{active.name}</span>
        <span className="role-chip">{active.role}</span>
      </div>
    );
  }

  return (
    <div className="org-switcher" ref={containerRef}>
      <button
        type="button"
        className="org-trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
      >
        <OrgAvatar name={active.name} />
        <span className="org-trigger-meta">
          <span className="org-trigger-name">{active.name}</span>
          <span className="org-trigger-role">{active.role}</span>
        </span>
        {pendingInvitations > 0 && (
          <span className="invite-dot" title={`${pendingInvitations} pending invitation(s)`} />
        )}
        <span className="org-caret" aria-hidden="true">▾</span>
      </button>

      {open && (
        <div className="org-menu" role="menu" aria-label="Your customer organizations">
          <div className="org-menu-label">Your customer organizations</div>
          {organizations.map((org) => {
            const isCurrent = org.slug === active.slug;
            return (
              <button
                key={org.slug}
                type="button"
                role="menuitem"
                className={`org-menu-item ${isCurrent ? 'is-current' : ''}`}
                onClick={() => {
                  setOpen(false);
                  if (!isCurrent) onSwitch(org.slug);
                }}
              >
                <OrgAvatar name={org.name} />
                <span className="org-item-name">{org.name}</span>
                <span className="org-item-role">{org.role}</span>
                {isCurrent && <span className="org-check" aria-label="Current">✓</span>}
              </button>
            );
          })}

          {pendingInvitations > 0 && (
            <div className="org-menu-footer muted">
              {pendingInvitations} pending invitation{pendingInvitations === 1 ? '' : 's'} waiting
            </div>
          )}

          {portalHref && administers && (
            <a
              href={portalHref(active.slug)}
              target="_blank"
              rel="noreferrer"
              className="org-menu-portal"
              role="menuitem"
              onClick={() => setOpen(false)}
            >
              Manage {active.name} (Admin Portal) ↗
            </a>
          )}
        </div>
      )}
    </div>
  );
}
