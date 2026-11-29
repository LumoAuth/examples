// Structured "How this works" CLI flow tracer for the Atlas Ops triage agent.
// Logs each HTTP step, safe decoded JWT claims (never raw tokens or secrets),
// and the matching LumoAuth documentation link.

export interface TraceStep {
  step: number;
  title: string;
  method?: string;
  url?: string;
  status?: number;
  note: string;
  claims?: Record<string, unknown>;
  docsHref: string;
}

const SAFE_CLAIMS = ['iss', 'sub', 'aud', 'scope', 'client_id', 'exp', 'iat', 'jti', 'cnf', 'act'] as const;

/** Decodes a JWT's header and non-sensitive claims for educational trace output. */
export function inspectSafeJwtClaims(jwt: string): Record<string, unknown> | undefined {
  const parts = jwt.trim().split('.');
  if (parts.length !== 3) return undefined;
  try {
    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')) as Record<string, unknown>;
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as Record<string, unknown>;
    const safePayload: Record<string, unknown> = {};
    for (const key of SAFE_CLAIMS) {
      if (payload[key] !== undefined) safePayload[key] = payload[key];
    }
    return {
      header: { alg: header.alg, typ: header.typ, kid: header.kid },
      payload: safePayload,
    };
  } catch {
    return undefined;
  }
}

export class FlowTracer {
  private readonly steps: TraceStep[] = [];

  record(input: Omit<TraceStep, 'step'>): TraceStep {
    const entry: TraceStep = { step: this.steps.length + 1, ...input };
    this.steps.push(entry);

    const requestLine = entry.method && entry.url ? ` [${entry.method} ${entry.url}${entry.status ? ` -> ${entry.status}` : ''}]` : '';
    console.log(`\n[How this works #${entry.step}] ${entry.title}${requestLine}`);
    console.log(`  Note: ${entry.note}`);
    if (entry.claims) {
      console.log(`  Decoded token claims: ${JSON.stringify(entry.claims)}`);
    }
    console.log(`  Docs: ${entry.docsHref}`);
    return entry;
  }

  summary(): TraceStep[] {
    return [...this.steps];
  }
}
