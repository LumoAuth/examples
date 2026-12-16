/**
 * The calendar and travel tools of Concierge (`@lumoauth/mcp` + MCP TypeScript SDK).
 *
 *   list_calendar_events   scope calendar:read
 *   create_calendar_event  scope calendar:write
 *   search_flights         scope travel:search
 *   book_flight            scope travel:book, and an approval of the person
 *
 * Every call carries a token in which `sub` is the person and `act.sub` is Concierge.
 * The server checks it, asks LumoAuth whether Concierge may use the tool, and gets a
 * short-lived token of the linked account from the Token Vault. It drops that token
 * after the call and never sees a refresh token or a password.
 *
 * `book_flight` also needs a just-in-time approval for exactly this flight at exactly
 * this price. Without one it answers with the approval that is missing. So it does not
 * matter what a model says or which tool it calls: no approval, no ticket.
 */
import express from 'express';
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { LumoAuthApiError } from '@lumoauth/agent';
import {
  InsufficientAuthorizationDetailsError,
  ToolAccessDeniedError,
  checkToolAccess,
  ensureJit,
  getCaller,
  lumoAuth,
  type LumoCaller,
  type VaultToken,
} from '@lumoauth/mcp';

const PORT = Number(process.env.PORT || 4102);
const LUMOAUTH_URL = (process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
const RESOURCE_URI = process.env.TRAVEL_MCP_URL || `http://localhost:${PORT}/mcp`;
const ACCOUNT_CONNECTIONS_URL = `${LUMOAUTH_URL}/account/connections`;

const CALENDAR = {
  label: 'Northwind Calendar',
  api: (process.env.CALENDAR_API_URL || 'http://localhost:4103').replace(/\/+$/, ''),
  connectionId: process.env.CALENDAR_CONNECTION_ID || '',
  setting: 'CALENDAR_CONNECTION_ID',
};
const TRAVEL = {
  label: 'Globex Travel',
  api: (process.env.TRAVEL_API_URL || 'http://localhost:4104').replace(/\/+$/, ''),
  connectionId: process.env.TRAVEL_CONNECTION_ID || '',
  setting: 'TRAVEL_CONNECTION_ID',
};
type Service = typeof CALENDAR;

const auth = lumoAuth({
  lumoauthUrl: LUMOAUTH_URL,
  orgId: process.env.LUMOAUTH_ORG_ID,
  serverId: process.env.TRAVEL_MCP_SERVER_ID,
  resource: RESOURCE_URI,
  clientId: process.env.TRAVEL_MCP_CLIENT_ID,
  clientSecret: process.env.TRAVEL_MCP_CLIENT_SECRET,
  // The Token Vault gives tokens to agents only, so this server asks as Concierge.
  agentClientId: process.env.AGENT_CLIENT_ID,
  agentClientSecret: process.env.AGENT_CLIENT_SECRET,
  // Ask for every call, so that a person who takes the access back is obeyed at once.
  vaultTokenTtl: 0,
  resourceName: 'Concierge Travel Tools',
});

interface Flight {
  id: string;
  flightNumber: string;
  origin: string;
  destination: string;
  date: string;
  priceUsd: number;
}

type Answer = Record<string, unknown>;

/** A refusal that the caller can read: `error` is a code, `message` is for people. */
class Refusal extends Error {
  constructor(
    readonly answer: Answer & { error: string; message: string },
  ) {
    super(answer.message);
  }
}

/** Gets a token of the person's linked account from the Token Vault. */
async function vaultToken(service: Service, extra: unknown): Promise<VaultToken> {
  if (!service.connectionId) {
    throw new Refusal({
      error: 'connection_not_configured',
      message: `${service.setting} is not set. Create the connection in the LumoAuth portal and paste its ID into .env.`,
    });
  }
  try {
    return await auth.vaultToken(service.connectionId, extra);
  } catch (error) {
    const body = error instanceof LumoAuthApiError ? (error.body as Answer | undefined) : undefined;
    const code = typeof body?.error === 'string' ? body.error : 'vault_error';
    console.warn(`[mcp-travel] The Token Vault refused ${service.label}: ${code}`);
    throw new Refusal({
      error: code,
      message: `Concierge has no access to your ${service.label} account. Open "Accounts agents can use", link ${service.label}, and allow Concierge.`,
      linkUrl: ACCOUNT_CONNECTIONS_URL,
    });
  }
}

/** Calls the outside service with a fresh vault token of the person. */
async function callService(service: Service, path: string, extra: unknown, body?: Answer): Promise<Answer> {
  const token = await vaultToken(service, extra);
  const response = await fetch(`${service.api}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      ...token.headers(),
      Accept: 'application/json',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = (await response.json().catch(() => ({}))) as Answer;
  if (response.status === 401) {
    throw new Refusal({
      error: 'link_expired',
      message: `${service.label} no longer accepts the link. Unlink the account and link it again.`,
      linkUrl: ACCOUNT_CONNECTIONS_URL,
    });
  }
  if (!response.ok) {
    throw new Refusal({
      error: String(data.error ?? 'service_error'),
      message: String(data.message ?? `${service.label} answered ${response.status}.`),
    });
  }
  return data;
}

/**
 * Wraps a tool: checks the caller, runs the tool, and turns a refusal into an answer.
 */
function guarded<Args>(tool: string, scope: string, handler: (args: Args, extra: unknown) => Promise<Answer>) {
  return async (args: Args, extra: unknown) => {
    try {
      // The token: a person, with an agent that acts for them, and the scope of this tool.
      await checkToolAccess(auth, tool, extra, { users: 'delegated', scopes: [scope], policy: false });
      const caller = getCaller(extra) as LumoCaller;
      if (!caller.isDelegated || !caller.actor) {
        throw new ToolAccessDeniedError('Only an agent that acts for a person may use this tool.');
      }
      // The tool grants that the seed wrote belong to Concierge, so ask about Concierge.
      if (!(await auth.toolPolicy().isAllowed({ ...caller, sub: caller.actor, isAgent: true }, tool))) {
        throw new ToolAccessDeniedError(`LumoAuth does not allow ${caller.actor} to use ${tool}.`);
      }
      return answer({ ok: true, ...(await handler(args, extra)) });
    } catch (error) {
      if (error instanceof InsufficientAuthorizationDetailsError) return answer({ ok: false, ...error.toJSON() }, true);
      if (error instanceof Refusal) return answer({ ok: false, ...error.answer }, true);
      if (error instanceof ToolAccessDeniedError) {
        return answer({ ok: false, error: 'access_denied', message: error.message }, true);
      }
      console.error(`[mcp-travel] ${tool} failed:`, error instanceof Error ? error.message : error);
      return answer({ ok: false, error: 'tool_failed', message: 'The tool failed. Try again.' }, true);
    }
  };
}

const answer = (payload: Answer, isError = false) => ({
  isError,
  content: [{ type: 'text' as const, text: JSON.stringify(payload) }],
});

/** The approval that a booking needs. The price is in it, so a new price needs a new approval. */
const bookingApproval = (flight: Flight) => ({
  type: 'flight_booking',
  actions: ['book'],
  identifier: `${flight.flightNumber} ${flight.origin}-${flight.destination} ${flight.date} ${flight.priceUsd} USD`,
});

/**
 * Approvals that already paid for a ticket, until they expire. With more than one
 * copy of this server, keep them in a shared store such as Redis or a database.
 */
const usedApprovals = new Map<string, number>();

/** The ID of the approved request. `auth.protect()` verified the token before this runs. */
function approvalOf(extra: unknown): { id: string; expiresAt: number } {
  const headers = (extra as { requestInfo?: { headers?: Record<string, unknown> } }).requestInfo?.headers ?? {};
  const payload = String(headers['x-lumoauth-jit-token'] ?? '').split('.')[1] ?? '';
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
    exp: number;
    permissions: { jit_request_id: string };
  };
  return { id: claims.permissions.jit_request_id, expiresAt: claims.exp * 1000 };
}

/** Uses an approval once. There is no `await` between the check and the note. */
function useApproval(extra: unknown): void {
  for (const [id, expiresAt] of usedApprovals) {
    if (expiresAt < Date.now() - 120_000) usedApprovals.delete(id);
  }
  const { id, expiresAt } = approvalOf(extra);
  if (!id || usedApprovals.has(id)) {
    throw new Refusal({ error: 'approval_already_used', message: 'This approval already paid for a ticket.' });
  }
  usedApprovals.set(id, expiresAt);
}

function buildMcpServer(): McpServer {
  const server = new McpServer({ name: 'concierge-travel-tools', version: '1.0.0' });

  const listEvents = { day: z.string().max(20).optional().describe('For example "Friday"') };
  server.registerTool(
    'list_calendar_events',
    { description: "Reads the person's linked calendar.", inputSchema: listEvents },
    guarded<{ day?: string }>('list_calendar_events', 'calendar:read', async ({ day }, extra) =>
      callService(CALENDAR, `/v1/events${day ? `?day=${encodeURIComponent(day)}` : ''}`, extra),
    ),
  );

  const newEvent = {
    title: z.string().min(1).max(200),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    startTime: z.string().max(10),
    endTime: z.string().max(10),
    location: z.string().max(200).optional(),
  };
  server.registerTool(
    'create_calendar_event',
    { description: "Adds an event to the person's linked calendar.", inputSchema: newEvent },
    guarded<z.infer<z.ZodObject<typeof newEvent>>>('create_calendar_event', 'calendar:write', async (args, extra) =>
      callService(CALENDAR, '/v1/events', extra, args),
    ),
  );

  const search = {
    destination: z.string().max(60).optional().describe('City or airport code, for example "Lisbon"'),
    day: z.string().max(20).optional().describe('For example "Friday"'),
  };
  server.registerTool(
    'search_flights',
    { description: "Searches flights with the person's linked travel account.", inputSchema: search },
    guarded<{ destination?: string; day?: string }>('search_flights', 'travel:search', async (args, extra) => {
      const query = new URLSearchParams(Object.entries(args).filter((e): e is [string, string] => Boolean(e[1])));
      return callService(TRAVEL, `/v1/flights?${query}`, extra);
    }),
  );

  const book = { flightId: z.string().min(1).max(40).describe('The id of a flight from search_flights') };
  server.registerTool(
    'book_flight',
    { description: 'Books a flight. Needs an approval of the person for this flight and price.', inputSchema: book },
    guarded<{ flightId: string }>('book_flight', 'travel:book', async ({ flightId }, extra) => {
      // The price comes from Globex Travel, not from the caller.
      const found = await callService(TRAVEL, `/v1/flights/${encodeURIComponent(flightId)}`, extra);
      const flight = found.flight as Flight;
      ensureJit(extra, 'book_flight', bookingApproval(flight));
      useApproval(extra);
      return callService(TRAVEL, '/v1/bookings', extra, { flightId: flight.id, priceUsd: flight.priceUsd });
    }),
  );

  return server;
}

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '64kb' }));

app.get('/healthz', (_req, res) => {
  res.json({ status: 'ok', service: 'concierge-mcp-travel' });
});

// Discovery documents for MCP clients (RFC 9728).
app.use(auth.router());

app.post('/mcp', auth.protect(), async (req, res) => {
  const server = buildMcpServer();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on('close', () => {
    void transport.close();
    void server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
});

app.listen(PORT, () => {
  console.log(`[mcp-travel] Calendar and travel tools for ${RESOURCE_URI} on port ${PORT}`);
});
