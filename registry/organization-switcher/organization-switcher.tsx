'use client';

import * as React from 'react';
import { Check, ChevronsUpDown, Mail, Settings2 } from 'lucide-react';

import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';

export interface CustomerOrganization {
  /** The slug of the customer organization. Pass it as `organization` at sign-in. */
  slug: string;
  name: string;
  /** The role of the person in this organization. */
  role?: string;
  logoUrl?: string;
}

export interface OrganizationSwitcherProps {
  organizations: CustomerOrganization[];
  /** The slug of the organization that the session is for. */
  current: string;
  /** Start sign-in again for another organization. */
  onSwitch?: (slug: string) => void;
  /** The number of invitations that wait for an answer. */
  pendingInvitations?: number;
  onOpenInvitations?: () => void;
  /** Builds the link to the customer admin portal. Shown to people who administer the organization. */
  portalHref?: (slug: string) => string;
  /** The roles that may open the portal. */
  adminRoles?: string[];
  className?: string;
}

function OrgAvatar({ org, className }: { org: CustomerOrganization; className?: string }) {
  const initials = org.name.split(/\s+/).slice(0, 2).map((word) => word[0]).join('').toUpperCase();
  return (
    <Avatar className={cn('size-6 rounded-md', className)}>
      {org.logoUrl && <AvatarImage src={org.logoUrl} alt="" />}
      <AvatarFallback className="rounded-md text-foreground text-[0.625rem] font-semibold">{initials}</AvatarFallback>
    </Avatar>
  );
}

export function OrganizationSwitcher({
  organizations,
  current,
  onSwitch,
  pendingInvitations = 0,
  onOpenInvitations,
  portalHref,
  adminRoles = ['owner', 'admin'],
  className,
}: OrganizationSwitcherProps) {
  const active = organizations.find((org) => org.slug === current) ?? organizations[0];
  if (!active) return null;
  const administers = Boolean(active.role && adminRoles.includes(active.role.toLowerCase()));

  // One organization and nothing else to choose: a label, not a menu.
  if (organizations.length === 1 && pendingInvitations === 0 && !(portalHref && administers)) {
    return (
      <span className={cn('inline-flex items-center gap-2 text-sm font-medium', className)}>
        <OrgAvatar org={active} />
        {active.name}
      </span>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger className={cn('rounded-md outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50', className)}>
        <span className="inline-flex h-9 w-56 items-center gap-2 rounded-md border bg-background px-2 text-sm shadow-xs hover:bg-accent">
          <OrgAvatar org={active} />
          <span className="min-w-0 flex-1 truncate text-left font-medium">{active.name}</span>
          {pendingInvitations > 0 && (
            <span className="size-2 shrink-0 rounded-full bg-amber-500">
              <span className="sr-only">{pendingInvitations === 1 ? '1 invitation' : `${pendingInvitations} invitations`}</span>
            </span>
          )}
          <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        {/* The label stands inside a group: the Base UI menu needs that, and the Radix menu allows it. */}
        <DropdownMenuGroup>
          <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Your organizations</DropdownMenuLabel>
          {organizations.map((org) => (
            <DropdownMenuItem key={org.slug} onClick={() => org.slug !== active.slug && onSwitch?.(org.slug)}>
              <OrgAvatar org={org} />
              <span className="min-w-0 flex-1 truncate">{org.name}</span>
              {org.role && <span className="text-xs text-muted-foreground capitalize">{org.role}</span>}
              {org.slug === active.slug && <Check className="text-foreground" aria-label="Current" />}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
        {pendingInvitations > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => onOpenInvitations?.()}>
              <Mail aria-hidden="true" />
              <span className="flex-1">Invitations</span>
              <Badge variant="secondary" className="tabular-nums">{pendingInvitations}</Badge>
            </DropdownMenuItem>
          </>
        )}
        {portalHref && administers && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => window.location.assign(portalHref(active.slug))}>
              <Settings2 aria-hidden="true" />
              Manage {active.name}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A plain button for a page that has no room for the menu. */
export function SwitchOrganizationButton({ onClick, className }: { onClick?: () => void; className?: string }) {
  return (
    <Button variant="outline" size="sm" onClick={onClick} className={className}>
      <ChevronsUpDown aria-hidden="true" />
      Switch organization
    </Button>
  );
}
