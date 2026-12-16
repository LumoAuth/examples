export interface FlowStep {
  id: string;
  title: string;
  state: 'pending' | 'active' | 'done' | 'failed';
  request?: { method: string; url: string };
  status?: number;
  elapsedMs?: number;
  note?: string;
  error?: string;
  token?: string;
  payload?: Record<string, unknown>;
  docsHref?: string;
}

export interface HealthResponse {
  status: string;
  service: string;
  configured: boolean;
  missing: string[];
  orgId: string | null;
  clientId: string | null;
  householdId: string;
  backchannelLogoutUri: string | null;
  connectedDevices: number;
}

export interface ViewerInfo {
  sub: string;
  email: string | null;
  name: string;
  clientId: string | null;
  iat: number | null;
  exp: number | null;
  scope: string;
}

export interface HouseholdInfo {
  id: string;
  name: string;
  object: string;
  isOwner: boolean;
  isMember: boolean;
}

export interface HouseholdProfile {
  id: string;
  name: string;
  subtitle: string;
  maturity: string;
  accent: string;
  avatarInitials: string;
  sharingModel: string;
  object: string;
  allowed: boolean;
  checkError: string | null;
  expandedSubjects: string[];
  titleCount: number;
}

export interface CatalogTitle {
  id: string;
  title: string;
  year: number;
  duration: string;
  rating: string;
  genre: string;
  resolution: string;
  backdrop: string;
  synopsis: string;
  profileId?: string;
}

export interface StreamSession {
  streamId: string;
  title: CatalogTitle;
  startedAt: string;
  bitrateMbps: number;
  audio: string;
  chapters: Array<{ atSeconds: number; label: string }>;
}

export interface ConnectedDevice {
  deviceId: string;
  deviceName: string;
  sub: string;
  email: string | null;
  name: string | null;
  status: 'active' | 'revoked';
  connectedAt: string;
  lastSeenAt: string;
  activeProfileId: string | null;
  liveSseConnections: number;
  revokedAt?: string;
  revokedReason?: string;
}

export interface HouseholdDevicesResponse {
  isOwner: boolean;
  devices: ConnectedDevice[];
  householdUrl: string;
  accountAppsUrl: string;
  traces: FlowStep[];
}

export class ApiRequestError extends Error {
  status: number;
  code: string;
  traces: FlowStep[];

  constructor(status: number, code: string, message: string, traces: FlowStep[] = []) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
    this.code = code;
    this.traces = traces;
  }
}

export async function fetchHealth(apiUrl: string): Promise<HealthResponse> {
  const res = await fetch(`${apiUrl}/health`, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as HealthResponse;
}

async function apiJson<T>(
  apiUrl: string,
  path: string,
  {
    method = 'GET',
    accessToken,
    deviceId,
    body,
  }: {
    method?: string;
    accessToken: string;
    deviceId: string;
    body?: Record<string, unknown>;
  },
): Promise<T> {
  const res = await fetch(`${apiUrl}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
      'X-Kinocast-Device-Id': deviceId,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const code = typeof data.error === 'string' ? data.error : `http_${res.status}`;
    const message =
      typeof data.message === 'string'
        ? data.message
        : typeof data.detail === 'string'
          ? data.detail
          : code;
    const traces = Array.isArray(data.traces) ? (data.traces as FlowStep[]) : [];
    throw new ApiRequestError(res.status, code, message, traces);
  }
  return data as T;
}

export function registerTvDevice(
  apiUrl: string,
  accessToken: string,
  deviceId: string,
  deviceName: string,
) {
  return apiJson<{
    device: ConnectedDevice;
    streamTicket: string;
    traces: FlowStep[];
  }>(apiUrl, '/api/devices/register', {
    method: 'POST',
    accessToken,
    deviceId,
    body: { deviceId, deviceName },
  });
}

/** Tells the API that the viewer signed out on the TV itself. */
export async function signOutTvDevice(apiUrl: string, accessToken: string, deviceId: string): Promise<void> {
  await fetch(`${apiUrl}/api/devices/sign-out`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'X-Kinocast-Device-Id': deviceId },
  }).catch(() => undefined);
}

export function fetchHouseholdProfiles(apiUrl: string, accessToken: string, deviceId: string) {
  return apiJson<{
    viewer: ViewerInfo;
    household: HouseholdInfo;
    profiles: HouseholdProfile[];
    traces: FlowStep[];
  }>(apiUrl, '/api/profiles', { accessToken, deviceId });
}

export function fetchProfileCatalog(
  apiUrl: string,
  accessToken: string,
  deviceId: string,
  profileId: string,
) {
  return apiJson<{
    profile: HouseholdProfile;
    titles: CatalogTitle[];
    traces: FlowStep[];
  }>(apiUrl, `/api/profiles/${encodeURIComponent(profileId)}/catalog`, {
    accessToken,
    deviceId,
  });
}

export function startTitleStream(
  apiUrl: string,
  accessToken: string,
  deviceId: string,
  titleId: string,
) {
  return apiJson<{
    stream: StreamSession;
    traces: FlowStep[];
  }>(apiUrl, `/api/streams/${encodeURIComponent(titleId)}/play`, {
    method: 'POST',
    accessToken,
    deviceId,
  });
}

export function fetchHouseholdDevices(apiUrl: string, accessToken: string, deviceId: string) {
  return apiJson<HouseholdDevicesResponse>(apiUrl, '/api/household/devices', {
    accessToken,
    deviceId,
  });
}

export function revokeHouseholdDevice(
  apiUrl: string,
  accessToken: string,
  deviceId: string,
  targetDeviceId: string,
) {
  return apiJson<{
    revoked: boolean;
    deviceId: string;
    lumoRevokeStatus: number | null;
    pushedStreams: number;
    traces: FlowStep[];
  }>(apiUrl, `/api/household/devices/${encodeURIComponent(targetDeviceId)}/revoke`, {
    method: 'POST',
    accessToken,
    deviceId,
  });
}

/** Stable identifier for this browser TV window so reloads re-attach cleanly. */
export function getOrCreateTvDeviceId(): string {
  const key = 'kinocast.tv.deviceId';
  try {
    const existing = window.localStorage.getItem(key);
    if (existing) return existing;
    const generated = `tv-${crypto.randomUUID()}`;
    window.localStorage.setItem(key, generated);
    return generated;
  } catch {
    return `tv-${crypto.randomUUID()}`;
  }
}
