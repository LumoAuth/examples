export interface FlowStep {
  id: string;
  title: string;
  state: 'pending' | 'active' | 'done' | 'failed';
  request?: { method: string; url: string };
  status?: number;
  note?: string;
  error?: string;
  token?: string;
  payload?: Record<string, unknown>;
  docsHref?: string;
  elapsedMs?: number;
}

export interface PersonDirectoryEntry {
  key: string;
  name: string;
  role: string;
  id: string;
  email: string;
}

export interface ShareRecord {
  id: string;
  object_namespace: 'folder' | 'document';
  object_id: string;
  relation: 'viewer' | 'editor' | 'owner';
  user_namespace: 'user' | 'group';
  user_id: string;
  user_relation: string;
  label: string;
  status: string;
  created_by: string;
  created_at: string;
}

export interface TupleSpec {
  objectNamespace: string;
  objectId: string;
  object: string;
  relation: string;
  userNamespace: string;
  userId: string;
  userRelation: string;
  subject: string;
  tuple: string;
  portalCreateUrl?: string | null;
  portalTuplesUrl?: string | null;
}

export interface FolderItem {
  id: string;
  name: string;
  description: string;
  owner_id: string;
  created_at: string;
  access: { viewer: boolean; editor: boolean };
  shares: ShareRecord[];
}

export interface DocumentSummary {
  id: string;
  folder_id: string;
  title: string;
  owner_id: string;
  updated_at: string;
  access: { viewer: boolean; editor: boolean };
}

export interface DocumentFull {
  id: string;
  folder_id: string;
  title: string;
  content: string;
  owner_id: string;
  updated_by: string;
  updated_at: string;
}

export interface CommentItem {
  id: string;
  document_id: string;
  author_id: string;
  author_email: string;
  body: string;
  created_at: string;
}

export interface WorkspaceResponse {
  caller: Record<string, unknown>;
  canComment: boolean;
  folders: FolderItem[];
  documents: DocumentSummary[];
  people: PersonDirectoryEntry[];
  designGroupSlug: string;
  portalBase: string;
  trace: FlowStep[];
}

export interface DocumentDetailResponse {
  document: DocumentFull;
  folder: FolderItem | null;
  access: { viewer: boolean; editor: boolean; owner: boolean };
  comments: CommentItem[];
  shares: ShareRecord[];
  trace: FlowStep[];
}

export interface ExpandTreeNode {
  type: 'union' | 'intersection' | 'leaf';
  object: string;
  relation: string;
  children: ExpandTreeNode[];
  subjects: string[];
}

export interface PathNode {
  object: string;
  relation: string;
  nodeType: string;
}

export interface ExplainResponse {
  object: string;
  relation: 'viewer' | 'editor' | 'owner';
  subject: string;
  subjectId: string;
  allowed: boolean;
  zanzibarCheck: Record<string, unknown>;
  authzen: { decision: boolean; context?: Record<string, unknown> };
  tree: ExpandTreeNode;
  groupExpansions: Record<string, string[]>;
  leafSubjects: string[];
  paths: PathNode[][];
  trace: FlowStep[];
}

export interface ReplayMatrixRow extends PersonDirectoryEntry {
  decision: boolean;
  context?: Record<string, unknown>;
}

export interface ReplayMatrixResponse {
  object: string;
  relation: 'viewer' | 'editor' | 'owner';
  results: ReplayMatrixRow[];
  trace: FlowStep[];
}

export interface HealthResponse {
  status: string;
  service: string;
  configured: boolean;
  missing: string[];
  lumoauthUrl: string;
  orgId: string | null;
  issuer: string | null;
  apiAudience: string;
  portal: Record<string, string | null>;
  designGroupSlug: string;
  people: PersonDirectoryEntry[];
}

export class ApiRequestError extends Error {
  status: number;
  detail: Record<string, unknown>;
  trace: FlowStep[];

  constructor(message: string, status: number, detail: Record<string, unknown>) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
    this.detail = detail;
    this.trace = Array.isArray(detail.trace) ? (detail.trace as FlowStep[]) : [];
  }
}

export async function apiFetch<T>(
  apiUrl: string,
  path: string,
  options: {
    method?: string;
    token?: string | null;
    body?: unknown;
  } = {},
): Promise<{ data: T; status: number; elapsedMs: number }> {
  const method = options.method ?? 'GET';
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  const started = performance.now();
  const response = await fetch(`${apiUrl}${path}`, {
    method,
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const elapsedMs = Math.round(performance.now() - started);

  const text = await response.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    parsed = { message: text };
  }

  if (!response.ok) {
    const detail = (parsed.detail && typeof parsed.detail === 'object' ? parsed.detail : parsed) as Record<string, unknown>;
    const msg =
      (typeof detail.message === 'string' && detail.message) ||
      (typeof detail.error_description === 'string' && detail.error_description) ||
      (typeof detail.error === 'string' && detail.error) ||
      `Request failed with status ${response.status}`;
    throw new ApiRequestError(msg, response.status, detail);
  }

  return { data: parsed as T, status: response.status, elapsedMs };
}
