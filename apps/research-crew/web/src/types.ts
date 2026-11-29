export interface DelegationActor {
  id: string;
  label: string;
  role: string;
  scopes?: string[];
  note?: string;
}

export interface InternalHop {
  service: string;
  verified: boolean;
  txnId?: string;
  purpose?: string;
  scope?: string;
  expiresIn?: number;
  requestedBy?: string;
  error?: string;
  checkedAt: string;
}

export interface TokenSummary {
  title: string;
  verified: boolean;
  header: Record<string, unknown>;
  payload: Record<string, unknown>;
}

export interface FlowStep {
  id: string;
  title: string;
  state: 'pending' | 'active' | 'done' | 'failed';
  request?: { method: string; url: string };
  status?: number;
  note?: string;
  error?: string;
  tokenClaims?: TokenSummary;
  docsHref?: string;
}

export interface ChainEvent {
  id: string;
  timestamp: string;
  kind: string;
  method: string;
  path: string;
  status: number;
  allowed: boolean;
  reason?: string;
  auditId?: string;
  traceId?: string;
  traceparent?: string;
  subject: string;
  subjectLabel: string;
  actors: DelegationActor[];
  rawActorChain: string[];
  scopes: string[];
  requiredScope?: string;
  transactionHops?: InternalHop[];
  accessTokenClaims?: TokenSummary;
  txnTokenClaims?: TokenSummary;
  steps?: FlowStep[];
}

export interface MarketReport {
  id: string;
  topic: string;
  title: string;
  summary: string;
  findings: string[];
  createdAt: string;
  traceId?: string;
  subject: string;
  actorChain: DelegationActor[];
}

export interface AgentSnapshot {
  key: string;
  id: string;
  name: string;
  capabilities: string[];
  cardStatus?: string;
  cardSigner?: string;
  budget?: Record<string, unknown>;
}

export interface ServiceHealth {
  status: string;
  service: string;
  issuer?: string;
  audience?: string;
  txnTokensReady?: boolean;
  hasUserToken?: boolean;
  llmMode?: string;
  missingEnv?: string[];
}

export interface ChainFeedResponse {
  events: ChainEvent[];
  reports: MarketReport[];
  agents: AgentSnapshot[];
  summary: {
    total: number;
    allowed: number;
    denied: number;
    traces: string[];
  };
}
