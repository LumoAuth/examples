export interface DecodedJwt {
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
  decodedToken?: DecodedJwt | null;
  tokenTitle?: string;
  tokenVerified?: boolean;
  docsHref?: string;
}

export interface JwksKeyInfo {
  kid: string;
  kty: string;
  alg: string;
  use: string;
  matchesSessionToken: boolean;
}

export interface BackchannelLogoutRecord {
  at: string;
  sid: string | null;
  sub: string | null;
  jti: string | null;
}

export interface ErpSummary {
  reachable: boolean;
  url: string;
  scimUsers: Array<{
    id: string;
    userName: string;
    displayName: string;
    active: boolean;
    lastModified: string;
  }>;
  idpCertSha256: string | null;
}

export interface WikiStatusPayload {
  isSignedIn: boolean;
  revokedByBackchannel: boolean;
  user: {
    sub: string;
    email: string | null;
    name: string | null;
    preferredUsername: string | null;
    sid: string | null;
  } | null;
  tokenKid: string | null;
  tokenAlg: string | null;
  tokenVerifiedByJwks: boolean;
  decodedAccessToken: DecodedJwt | null;
  discovery: {
    issuer: string;
    jwksUri: string;
    endSessionEndpoint: string | null;
  } | null;
  jwksKeys: JwksKeyInfo[];
  rotationOverlapActive: boolean;
  backchannelLogouts: BackchannelLogoutRecord[];
  erp: ErpSummary;
  steps: FlowStep[];
  portalLinks: {
    signingKeys: string;
    applications: string;
    ldap: string;
    samlCreate: string;
    integrations: string;
    hris: string;
  };
}
