/**
 * Structured "How this works" flow tracer for the Concierge agent.
 *
 * Records every LumoAuth, MCP, and Token Vault step so both the mobile web UI's
 * HowThisWorks panel and terminal logs show requests, HTTP statuses, decoded
 * JWT claims, and verified docs.lumoauth.dev links — never raw secrets or
 * third-party credentials.
 */
import { decodeJwt } from '@lumoauth/agent';

export interface FlowStep {
  id: string;
  title: string;
  state: 'pending' | 'active' | 'done' | 'failed';
  request?: { method: string; url: string };
  status?: number;
  note?: string;
  error?: string;
  /** Optional LumoAuth JWT for the browser TokenInspector (never third-party vault tokens or secrets). */
  token?: string;
  docsHref?: string;
}

export const DOCS = {
  delegation: 'https://docs.lumoauth.dev/agents/delegation',
  tokenVault: 'https://docs.lumoauth.dev/agents/token-vault',
  pushApproval: 'https://docs.lumoauth.dev/agents/push-approval',
  budgets: 'https://docs.lumoauth.dev/agents/registry',
  aiGateways: 'https://docs.lumoauth.dev/agents/ai-gateways',
  cimd: 'https://docs.lumoauth.dev/mcp/client-id-metadata-documents',
  dcr: 'https://docs.lumoauth.dev/oauth/register',
  mcpServer: 'https://docs.lumoauth.dev/mcp/server-implementation',
  passkeys: 'https://docs.lumoauth.dev/user-guide/authentication/passkeys',
} as const;

export function summarizeJwtClaims(jwt: string): Record<string, unknown> | null {
  try {
    const { header, claims } = decodeJwt(jwt);
    return {
      alg: header.alg,
      typ: header.typ,
      iss: claims.iss,
      sub: claims.sub,
      act: claims.act,
      aud: claims.aud,
      scope: claims.scope,
      exp: claims.exp,
    };
  } catch {
    return null;
  }
}

export class FlowTracer {
  private readonly steps: FlowStep[] = [];
  private seq = 0;

  record(step: Omit<FlowStep, 'id'> & { id?: string }): FlowStep {
    this.seq += 1;
    const entry: FlowStep = {
      id: step.id ?? `step-${Date.now()}-${this.seq}`,
      title: step.title,
      state: step.state,
      ...(step.request ? { request: step.request } : {}),
      ...(step.status !== undefined ? { status: step.status } : {}),
      ...(step.note ? { note: step.note } : {}),
      ...(step.error ? { error: step.error } : {}),
      ...(step.token ? { token: step.token } : {}),
      ...(step.docsHref ? { docsHref: step.docsHref } : {}),
    };
    this.steps.push(entry);

    // Emit a structured single-line log with decoded claims only (never raw tokens or secrets).
    const claims = entry.token ? summarizeJwtClaims(entry.token) : null;
    const reqPart = entry.request ? `${entry.request.method} ${entry.request.url}` : '';
    const statusPart = entry.status !== undefined ? ` -> ${entry.status}` : '';
    console.log(
      `[concierge:trace] [${entry.state}] ${entry.title}${reqPart ? ` | ${reqPart}${statusPart}` : ''}${
        entry.docsHref ? ` | ${entry.docsHref}` : ''
      }`,
    );
    if (claims) {
      console.log(`[concierge:claims] ${JSON.stringify(claims)}`);
    }
    return entry;
  }

  all(): FlowStep[] {
    return [...this.steps];
  }
}
