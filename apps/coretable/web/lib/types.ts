import type { DecodedJwt } from './jwt';

export interface FlowStep {
  id: string;
  title: string;
  state: 'pending' | 'active' | 'done' | 'failed';
  request?: { method: string; url: string };
  status?: number;
  note?: string;
  error?: string;
  decodedToken?: DecodedJwt | null;
  tokenTitle?: string;
  tokenVerified?: boolean;
  docsHref?: string;
}

export interface CustomerOrganization {
  id: string;
  slug: string;
  name: string;
  role: string;
  logoUrl?: string;
  ssoMode?: string;
}

export interface ProjectItem {
  id: string;
  key: string;
  title: string;
  status: 'planned' | 'in_progress' | 'done';
  owner: string;
  updatedAt: string;
}

export interface OrgMember {
  id: number;
  status: string;
  joinedAt?: string;
  user?: { id: string; email: string; name?: string | null };
  role?: { id: number; slug: string; name: string } | null;
}

export interface OrgInvitation {
  id: number;
  email: string;
  status: string;
  expiresAt?: string;
  role?: { id: number; slug: string; name: string } | null;
}

export interface WebhookEventLog {
  deliveryId: string;
  event: string;
  receivedAt: string;
  verified: string;
  action: string;
  summary: {
    organization: string | null;
    userId: string | null;
    email: string | null;
    role: string | null;
  };
}

export interface RevokedUserRecord {
  userId: string;
  reason: string;
  at: string;
  deliveryId?: string;
}

export interface RolePermissions {
  canRead: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canManageOrg: boolean;
}

export interface WorkspacePayload {
  sessionEnded?: boolean;
  sessionError?: string;
  user: { sub: string; email: string | null; name: string | null } | null;
  activeOrganization: CustomerOrganization | null;
  organizations: CustomerOrganization[];
  pendingInvitations: number;
  permissions: RolePermissions;
  portalUrl: string | null;
  portalBaseUrl: string | null;
  projects: ProjectItem[];
  members: OrgMember[];
  invitations: OrgInvitation[];
  webhookEvents: WebhookEventLog[];
  revokedUsers: RevokedUserRecord[];
  steps: FlowStep[];
}
