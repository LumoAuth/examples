/**
 * Collects the steps that the panel "How this works" shows. A step holds the
 * claims of a token, never the token itself.
 */
import { LumoAuthApiError, decodeJwt } from '@lumoauth/agent';

export interface TokenClaims {
  header: Record<string, unknown>;
  payload: Record<string, unknown>;
}

export interface FlowStep {
  id: string;
  title: string;
  state: 'pending' | 'done' | 'failed';
  request?: { method: string; url: string };
  status?: number;
  note?: string;
  error?: string;
  claims?: TokenClaims;
  docsHref?: string;
}

const docs = (path: string) => `https://docs.lumoauth.dev/${path}`;
export const DOCS = {
  delegation: docs('agents/delegation'),
  tokenVault: docs('agents/token-vault'),
  jit: docs('agents/jit'),
  budgets: docs('agents/registry'),
  mcpServer: docs('mcp/server-implementation'),
} as const;

const SHOWN = ['iss', 'sub', 'act', 'aud', 'scope', 'client_id', 'iat', 'exp'];

/** The claims to show. An approval token keeps its details in `permissions`. */
export function claimsOf(jwt: string): TokenClaims {
  const { header, claims } = decodeJwt(jwt);
  const payload = claims as Record<string, unknown>;
  const permissions = payload.permissions as Record<string, unknown> | undefined;
  return {
    header: { alg: header.alg, typ: header.typ },
    payload: {
      ...Object.fromEntries(SHOWN.filter((name) => name in payload).map((name) => [name, payload[name]])),
      ...(permissions?.authorization_details ? { authorization_details: permissions.authorization_details } : {}),
      ...(permissions?.act ? { act: permissions.act } : {}),
    },
  };
}

/** The HTTP status that LumoAuth answered, when the error has one. */
export function statusOf(error: unknown): number | undefined {
  return error instanceof LumoAuthApiError ? error.statusCode : undefined;
}

export class FlowTracer {
  private readonly steps: FlowStep[] = [];

  record(step: Omit<FlowStep, 'id'>): void {
    this.steps.push({ id: crypto.randomUUID(), ...step });
    const request = step.request ? ` ${step.request.method} ${step.request.url}` : '';
    console.log(`[agent] ${step.state}: ${step.title}${request}${step.status ? ` -> ${step.status}` : ''}`);
  }

  all(): FlowStep[] {
    return [...this.steps];
  }
}
