/**
 * Concierge agent service — OpenAI Agents SDK (`@openai/agents`) + `@lumoauth/agent`.
 *
 * Responsibilities:
 *   - Serves Concierge's Client ID Metadata Document at `/oauth/client-metadata.json`
 *   - Exchanges the signed-in person's access token for a delegated JWT (RFC 8693)
 *     addressed to the Travel MCP server (`sub` = person, `act.sub` = Concierge)
 *   - Runs an OpenAI Agents SDK loop using an AI Gateway virtual key when configured
 *     (or a deterministic local planner when no LLM key is set)
 *   - Calls the Travel MCP server over Streamable HTTP so the MCP server fetches
 *     short-lived Token Vault tokens on the person's behalf
 *   - Sends LumoAuth push approvals to the person's phone with the flight price in
 *     `meta` before booking, and only executes `book_flight` after `status === 'approved'`
 *   - Reads and reports daily token and cost usage to LumoAuth's agent budget API
 */
import { randomUUID } from 'node:crypto';
import express from 'express';
import OpenAI from 'openai';
import {
  Agent,
  run,
  setDefaultOpenAIClient,
  setOpenAIAPI,
  setTracingDisabled,
  tool,
} from '@openai/agents';
import { z } from 'zod';
import {
  LumoAgent,
  LumoAuthApiError,
  LumoAuthApprovalNotDeliveredError,
  LumoAuthBudgetExceededError,
  LumoAuthRateLimitError,
  decodeJwt,
  type AgentBudget,
} from '@lumoauth/agent';
import { buildCimdDocument, registerDynamicMcpClient } from './cimd.js';
import { DOCS, FlowTracer, type FlowStep } from './tracer.js';

const PORT = Number(process.env.PORT || 4101);
const LUMOAUTH_URL = (process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
const LUMOAUTH_ORG_ID = process.env.LUMOAUTH_ORG_ID || '';
const APP_URL = (process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '');
const TRAVEL_MCP_URL = (process.env.TRAVEL_MCP_URL || 'http://localhost:4102/mcp').replace(/\/+$/, '');
const CIMD_CLIENT_ID =
  process.env.CONCIERGE_CIMD_CLIENT_ID || `http://localhost:${PORT}/oauth/client-metadata.json`;
const OPENAI_MODEL = process.env.OPENAI_MODEL || 'gpt-5-mini';

const AI_GATEWAY_BASE_URL = process.env.AI_GATEWAY_BASE_URL || '';
const AI_GATEWAY_API_KEY = process.env.AI_GATEWAY_API_KEY || '';
const OPENAI_API_KEY = process.env.OPENAI_API_KEY || '';

const MODEL_API_KEY = AI_GATEWAY_API_KEY || OPENAI_API_KEY;
const USING_AI_GATEWAY = Boolean(AI_GATEWAY_API_KEY);

// Route OpenAI Agents SDK through the organization's AI Gateway key when configured.
setTracingDisabled(true);
if (MODEL_API_KEY) {
  const client = new OpenAI({
    apiKey: MODEL_API_KEY,
    ...(AI_GATEWAY_BASE_URL ? { baseURL: AI_GATEWAY_BASE_URL } : {}),
  });
  setDefaultOpenAIClient(client);
  if (AI_GATEWAY_BASE_URL) {
    setOpenAIAPI('chat_completions');
  }
}

let cachedAgent: LumoAgent | null = null;
function getLumoAgent(): LumoAgent {
  if (!cachedAgent) {
    cachedAgent = new LumoAgent({
      baseUrl: LUMOAUTH_URL,
      orgId: LUMOAUTH_ORG_ID,
      clientId: process.env.AGENT_CLIENT_ID,
      clientSecret: process.env.AGENT_CLIENT_SECRET,
    });
  }
  return cachedAgent;
}

interface FlightOffer {
  id: string;
  flightNumber: string;
  carrier: string;
  origin: string;
  destination: string;
  destinationCity: string;
  day: string;
  date: string;
  departureTime: string;
  arrivalTime: string;
  stops: number;
  cabin: string;
  priceUsd: number;
}

interface PendingBooking {
  approvalToken: string;
  taskId: string;
  sessionId: string;
  userAccessToken: string;
  userEmail: string;
  flight: FlightOffer;
  addToCalendar: boolean;
  meta: Record<string, string | number>;
  delivery: string[];
  expiresAt: string | null;
  status: 'pending' | 'approved' | 'denied' | 'expired';
  completed?: {
    booking: Record<string, unknown> | null;
    calendarEvent: Record<string, unknown> | null;
  };
}

const pendingBookings = new Map<string, PendingBooking>();

/** Catalog fallback used to populate push approval metadata if Globex Travel is not yet linked. */
const KNOWN_FLIGHTS: Record<string, FlightOffer> = {
  'FLT-TP204': {
    id: 'FLT-TP204',
    flightNumber: 'TP-204',
    carrier: 'Atlantic Air',
    origin: 'BOS',
    destination: 'LIS',
    destinationCity: 'Lisbon',
    day: 'Friday',
    date: '2026-12-04',
    departureTime: '14:15',
    arrivalTime: '20:30',
    stops: 0,
    cabin: 'Economy Flex',
    priceUsd: 640,
  },
  'FLT-NA812': {
    id: 'FLT-NA812',
    flightNumber: 'NA-812',
    carrier: 'Northwind Air',
    origin: 'BOS',
    destination: 'LIS',
    destinationCity: 'Lisbon',
    day: 'Friday',
    date: '2026-12-04',
    departureTime: '15:40',
    arrivalTime: '23:10',
    stops: 1,
    cabin: 'Economy',
    priceUsd: 590,
  },
  'FLT-AC441': {
    id: 'FLT-AC441',
    flightNumber: 'AC-441',
    carrier: 'Alpine Jet',
    origin: 'BOS',
    destination: 'ZRH',
    destinationCity: 'Zurich',
    day: 'Friday',
    date: '2026-12-04',
    departureTime: '17:55',
    arrivalTime: '07:20+1',
    stops: 0,
    cabin: 'Business Class',
    priceUsd: 1280,
  },
};

function apiPath(suffix: string): string {
  return `/orgs/${LUMOAUTH_ORG_ID || '<org>'}/api/v1${suffix}`;
}

function httpStatusFromError(error: unknown, fallback: number): number {
  if (error instanceof LumoAuthApiError && typeof error.statusCode === 'number') {
    if (error.statusCode >= 400 && error.statusCode < 600) return error.statusCode;
  }
  return fallback;
}

/**
 * Calls one tool on the LumoAuth-protected Travel MCP server over Streamable HTTP.
 */
async function callMcpTool(
  delegatedToken: string,
  toolName: string,
  args: Record<string, unknown>,
  tracer: FlowTracer,
): Promise<Record<string, unknown>> {
  const response = await fetch(TRAVEL_MCP_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${delegatedToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: randomUUID(),
      method: 'tools/call',
      params: { name: toolName, arguments: args },
    }),
  });

  const rawText = await response.text();
  if (!response.ok) {
    tracer.record({
      title: `Travel MCP refused tool "${toolName}"`,
      state: 'failed',
      request: { method: 'POST', url: TRAVEL_MCP_URL },
      status: response.status,
      error: rawText.slice(0, 260),
      docsHref: DOCS.mcpServer,
    });
    return { ok: false, error: 'mcp_http_error', status: response.status, detail: rawText.slice(0, 260) };
  }

  // Streamable HTTP may answer with `application/json` or `text/event-stream` lines.
  let rpcPayload: Record<string, unknown> = {};
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('text/event-stream')) {
    const dataLine = rawText
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim())
      .filter(Boolean)
      .pop();
    if (dataLine) rpcPayload = JSON.parse(dataLine) as Record<string, unknown>;
  } else if (rawText.trim()) {
    rpcPayload = JSON.parse(rawText) as Record<string, unknown>;
  }

  if (rpcPayload.error) {
    const errObj = rpcPayload.error as Record<string, unknown>;
    tracer.record({
      title: `MCP tool "${toolName}" returned an error`,
      state: 'failed',
      request: { method: 'POST', url: TRAVEL_MCP_URL },
      status: response.status,
      error: String(errObj.message || JSON.stringify(errObj)),
      docsHref: DOCS.mcpServer,
    });
    return { ok: false, error: 'mcp_rpc_error', message: String(errObj.message || 'Tool failed') };
  }

  const result = (rpcPayload.result ?? {}) as {
    isError?: boolean;
    content?: Array<{ type?: string; text?: string }>;
  };
  const textEntry = result.content?.find((item) => item.type === 'text')?.text ?? '{}';
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(textEntry) as Record<string, unknown>;
  } catch {
    parsed = { ok: !result.isError, text: textEntry };
  }

  const ok = parsed.ok !== false && !result.isError;
  tracer.record({
    title: `Called MCP tool "${toolName}" (Token Vault brokered)`,
    state: ok ? 'done' : 'failed',
    request: { method: 'POST', url: `${TRAVEL_MCP_URL}#${toolName}` },
    status: response.status,
    note: ok
      ? `MCP server verified the delegated JWT and fetched a short-lived vault token (expires ${
          (parsed.vault as { expiresAt?: string } | undefined)?.expiresAt ?? 'soon'
        }).`
      : undefined,
    error: !ok ? String(parsed.message || parsed.error || 'Token Vault refused the request.') : undefined,
    docsHref: parsed.error ? DOCS.tokenVault : DOCS.mcpServer,
  });

  return parsed;
}

/**
 * Exchanges the signed-in person's access token + Concierge's agent token for an
 * RFC 8693 delegated JWT targeting the Travel MCP server.
 */
async function exchangeDelegatedToken(
  sessionId: string,
  userAccessToken: string,
  tracer: FlowTracer,
): Promise<string> {
  const agent = getLumoAgent();
  agent.delegation.setUserToken(sessionId, userAccessToken);

  try {
    const delegated = await agent.delegation.exchange(
      sessionId,
      ['calendar:read', 'calendar:write', 'travel:search', 'travel:book'],
      { resource: TRAVEL_MCP_URL },
    );
    let subject = 'user';
    let actor = agent.clientId;
    try {
      const decoded = decodeJwt(delegated);
      subject = String(decoded.claims.sub ?? subject);
      const act = decoded.claims.act as { sub?: string } | undefined;
      if (act?.sub) actor = act.sub;
    } catch {}

    tracer.record({
      title: 'Exchanged tokens for a delegated Travel MCP JWT (RFC 8693)',
      state: 'done',
      request: { method: 'POST', url: apiPath('/oauth/token') },
      status: 200,
      note: `Issued delegated JWT with sub="${subject}" and act.sub="${actor}" for audience ${TRAVEL_MCP_URL}.`,
      token: delegated,
      docsHref: DOCS.delegation,
    });
    return delegated;
  } catch (error) {
    const status = httpStatusFromError(error, 400);
    const message =
      error instanceof LumoAuthBudgetExceededError
        ? 'Concierge spent its daily LumoAuth budget.'
        : error instanceof Error
          ? error.message
          : 'Delegated token exchange was refused.';
    tracer.record({
      title: 'Delegated token exchange refused',
      state: 'failed',
      request: { method: 'POST', url: apiPath('/oauth/token') },
      status,
      error: message,
      docsHref: DOCS.delegation,
    });
    throw error;
  }
}

/**
 * Starts a LumoAuth push approval on the person's phone with the exact flight price
 * and route inside `meta`. Never books the flight before `status === 'approved'`.
 */
async function startFlightApproval(params: {
  flight: FlightOffer;
  userEmail: string;
  userAccessToken: string;
  sessionId: string;
  addToCalendar: boolean;
  tracer: FlowTracer;
}): Promise<{
  ok: boolean;
  pending?: PendingBooking;
  notDelivered?: { reason: string; message: string; securityUrl: string };
}> {
  const agent = getLumoAgent();
  const taskId = `flight-${params.flight.flightNumber.toLowerCase()}-${Date.now()}`;
  const route = `${params.flight.origin} -> ${params.flight.destination} (${params.flight.destinationCity})`;
  const meta: Record<string, string | number> = {
    amount_usd: `$${params.flight.priceUsd} USD`,
    flight: params.flight.flightNumber,
    carrier: params.flight.carrier,
    route,
    departure: `${params.flight.day} ${params.flight.date} ${params.flight.departureTime}`,
    cabin: params.flight.cabin,
  };
  const reason = `Book ${params.flight.carrier} ${params.flight.flightNumber} to ${params.flight.destinationCity} (${params.flight.day}) for $${params.flight.priceUsd} USD`;

  try {
    const created = await agent.approvals.create({
      taskId,
      reason,
      impact: 'high',
      onBehalfOf: params.userEmail,
      meta,
    });

    if (created.status === 'email_fallback_sent' || !created.token) {
      const securityUrl = `${LUMOAUTH_URL}/account/security`;
      const message =
        created.message ||
        'No enrolled LumoAuth phone app was found for this account. Enroll the LumoAuth app under Sign-in & security and try again.';
      params.tracer.record({
        title: 'Push approval not delivered (no enrolled phone app)',
        state: 'failed',
        request: { method: 'POST', url: apiPath('/agents/me/approvals') },
        status: 202,
        error: message,
        docsHref: DOCS.pushApproval,
      });
      return {
        ok: false,
        notDelivered: { reason: 'email_fallback_sent', message, securityUrl },
      };
    }

    const record: PendingBooking = {
      approvalToken: created.token,
      taskId: created.taskId,
      sessionId: params.sessionId,
      userAccessToken: params.userAccessToken,
      userEmail: params.userEmail,
      flight: params.flight,
      addToCalendar: params.addToCalendar,
      meta,
      delivery: created.delivery,
      expiresAt: created.expiresAt,
      status: 'pending',
    };
    pendingBookings.set(created.token, record);

    params.tracer.record({
      title: `Sent push approval for $${params.flight.priceUsd} ${params.flight.destinationCity} flight`,
      state: 'done',
      request: { method: 'POST', url: apiPath('/agents/me/approvals') },
      status: 201,
      note: `Waiting for ${params.userEmail} to tap Approve or Deny (delivered via ${
        created.delivery.length ? created.delivery.join(', ') : 'push'
      }).`,
      docsHref: DOCS.pushApproval,
    });
    return { ok: true, pending: record };
  } catch (error) {
    if (error instanceof LumoAuthApprovalNotDeliveredError) {
      const securityUrl = `${LUMOAUTH_URL}/account/security`;
      params.tracer.record({
        title: 'Push approval not delivered',
        state: 'failed',
        request: { method: 'POST', url: apiPath('/agents/me/approvals') },
        status: 428,
        error: error.message,
        docsHref: DOCS.pushApproval,
      });
      return {
        ok: false,
        notDelivered: { reason: error.reason, message: error.message, securityUrl },
      };
    }
    throw error;
  }
}

async function reportModelUsage(
  tokens: number,
  costUsd: number,
  tracer: FlowTracer,
): Promise<AgentBudget | null> {
  const agent = getLumoAgent();
  try {
    const { budget } = await agent.reportUsage({ tokens, costUsd });
    tracer.record({
      title: 'Reported model token and cost usage to LumoAuth',
      state: budget.exhausted ? 'failed' : 'done',
      request: { method: 'POST', url: apiPath('/agents/me/usage') },
      status: 200,
      note: `Reported ${tokens} tokens ($${costUsd.toFixed(4)}). Today: ${
        budget.tokens_used_today ?? 0
      } / ${budget.max_tokens_per_day ?? 'unlimited'} tokens${
        USING_AI_GATEWAY ? ' (routed through AI Gateway key)' : ''
      }.`,
      docsHref: USING_AI_GATEWAY ? DOCS.aiGateways : DOCS.budgets,
    });
    return budget;
  } catch (error) {
    if (error instanceof LumoAuthBudgetExceededError || error instanceof LumoAuthRateLimitError) {
      tracer.record({
        title: 'Agent daily budget exhausted',
        state: 'failed',
        request: { method: 'POST', url: apiPath('/agents/me/usage') },
        status: 429,
        error: error.message,
        docsHref: DOCS.budgets,
      });
    }
    return null;
  }
}

function pickRequestedFlight(message: string, foundFlights: FlightOffer[]): FlightOffer {
  const lower = message.toLowerCase();
  if (lower.includes('zurich') || lower.includes('zrh') || lower.includes('ac-441') || lower.includes('1280') || lower.includes('1,280')) {
    return foundFlights.find((f) => f.id === 'FLT-AC441') ?? KNOWN_FLIGHTS['FLT-AC441'];
  }
  if (lower.includes('na-812') || lower.includes('590')) {
    return foundFlights.find((f) => f.id === 'FLT-NA812') ?? KNOWN_FLIGHTS['FLT-NA812'];
  }
  return foundFlights.find((f) => f.id === 'FLT-TP204') ?? foundFlights[0] ?? KNOWN_FLIGHTS['FLT-TP204'];
}

const app = express();
app.use(express.json());

// 1. Health & runtime status
app.get('/healthz', (_req, res) => {
  res.json({
    status: 'ok',
    service: 'concierge-agent',
    cimdClientId: CIMD_CLIENT_ID,
    travelMcpUrl: TRAVEL_MCP_URL,
    modelMode: MODEL_API_KEY
      ? USING_AI_GATEWAY
        ? `ai-gateway (${OPENAI_MODEL})`
        : `openai (${OPENAI_MODEL})`
      : 'deterministic-planner',
    configured: Boolean(LUMOAUTH_ORG_ID && process.env.AGENT_CLIENT_ID && process.env.AGENT_CLIENT_SECRET),
  });
});

// 2. Client ID Metadata Document (CIMD)
app.get('/oauth/client-metadata.json', (_req, res) => {
  const doc = buildCimdDocument({
    clientId: CIMD_CLIENT_ID,
    appUrl: APP_URL,
    privateKeyPem: process.env.CIMD_PRIVATE_KEY,
  });
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=60');
  res.json(doc);
});

// 3. Agent identity, daily budget, and allowed Token Vault connections
app.get('/state', async (_req, res) => {
  const tracer = new FlowTracer();
  try {
    const agent = getLumoAgent();
    const [identity, budget, connections] = await Promise.all([
      agent.getCurrentAgent(),
      agent.budget(),
      agent.listConnections(),
    ]);
    const capabilitiesCount = identity.capabilities?.length ?? 0;
    tracer.record({
      title: 'Loaded Concierge identity, daily budget, and Token Vault connections',
      state: 'done',
      request: { method: 'GET', url: apiPath('/agents/me/connections') },
      status: 200,
      note: `${identity.name} holds ${capabilitiesCount} capabilities and can see ${connections.length} Token Vault connection(s).`,
      docsHref: DOCS.tokenVault,
    });
    res.json({
      ok: true,
      identity,
      budget,
      connections,
      cimdClientId: CIMD_CLIENT_ID,
      usingAiGateway: USING_AI_GATEWAY,
      steps: tracer.all(),
    });
  } catch (error) {
    const status = httpStatusFromError(error, 500);
    const message = error instanceof Error ? error.message : String(error);
    tracer.record({
      title: 'Could not read Concierge state from LumoAuth',
      state: 'failed',
      request: { method: 'GET', url: apiPath('/agents/me') },
      status,
      error: message,
      docsHref: DOCS.budgets,
    });
    res.status(status).json({
      ok: false,
      error: message,
      steps: tracer.all(),
    });
  }
});

// 4. Main conversational turn on behalf of the signed-in user
app.post('/chat', async (req, res) => {
  const tracer = new FlowTracer();
  const body = (req.body ?? {}) as {
    message?: string;
    userAccessToken?: string;
    userEmail?: string;
    sessionId?: string;
  };

  const message = (body.message || '').trim();
  const userAccessToken = (body.userAccessToken || '').trim();
  const userEmail = (body.userEmail || process.env.APPROVER_EMAIL || '').trim();
  const sessionId = (body.sessionId || userEmail || 'concierge-session').trim();

  if (!message) {
    return res.status(400).json({ ok: false, error: 'message is required.' });
  }
  if (!userAccessToken) {
    return res.status(401).json({
      ok: false,
      error: 'No user access token was provided. Sign in with a passkey or magic link first.',
    });
  }

  // Record CIMD metadata identity used for MCP client discovery
  tracer.record({
    title: 'Published Client ID Metadata Document (CIMD) for MCP client identity',
    state: 'done',
    request: { method: 'GET', url: CIMD_CLIENT_ID },
    status: 200,
    note: CIMD_CLIENT_ID.startsWith('https://')
      ? 'LumoAuth validates this public HTTPS metadata document on demand without pre-registration.'
      : 'Served locally; expose over HTTPS with `lumo tunnel` and set CONCIERGE_CIMD_CLIENT_ID for live CIMD validation.',
    docsHref: DOCS.cimd,
  });

  // Step A: RFC 8693 delegated token exchange (person as sub, Concierge as act.sub)
  let delegatedToken: string;
  try {
    delegatedToken = await exchangeDelegatedToken(sessionId, userAccessToken, tracer);
  } catch (error) {
    const status = httpStatusFromError(error, 403);
    return res.status(status).json({
      ok: false,
      revoked: true,
      error: error instanceof Error ? error.message : 'Delegated token exchange refused.',
      reply:
        'LumoAuth refused my delegated token request. If you removed Concierge under "My agents", sign in again to re-authorize it.',
      steps: tracer.all(),
    });
  }

  let calendarData: Record<string, unknown> | null = null;
  let flightsData: Record<string, unknown> | null = null;
  let pendingApproval: PendingBooking | null = null;
  let approvalNotDelivered: { reason: string; message: string; securityUrl: string } | null = null;
  let reply = '';
  let tokensUsed = 420;
  let costUsd = 0.0012;

  try {
    if (MODEL_API_KEY) {
      // Live OpenAI Agents SDK loop (routed through AI Gateway when AI_GATEWAY_API_KEY is set)
      const readCalendarTool = tool({
        name: 'read_calendar',
        description: 'Read the user\'s calendar events for a day such as Friday through the Travel MCP server.',
        parameters: z.object({ day: z.string().nullable() }),
        execute: async ({ day }) => {
          calendarData = await callMcpTool(
            delegatedToken,
            'list_calendar_events',
            day ? { day } : {},
            tracer,
          );
          return JSON.stringify(calendarData);
        },
      });

      const searchFlightsTool = tool({
        name: 'search_flights',
        description: 'Search flights for a destination city (e.g. Lisbon or Zurich) and day through the Travel MCP server.',
        parameters: z.object({ destination: z.string(), day: z.string().nullable() }),
        execute: async ({ destination, day }) => {
          flightsData = await callMcpTool(
            delegatedToken,
            'search_flights',
            { destination, ...(day ? { day } : {}) },
            tracer,
          );
          return JSON.stringify(flightsData);
        },
      });

      const requestFlightApprovalTool = tool({
        name: 'request_flight_approval',
        description:
          'Send a push approval request to the user\'s phone before purchasing a flight. Always call this before booking; never claim a flight is booked before the user approves on their phone.',
        parameters: z.object({
          flightId: z.string().describe('Flight ID such as FLT-TP204, FLT-NA812, or FLT-AC441'),
          addToCalendar: z.boolean().describe('Whether to add the flight to the calendar once approved'),
        }),
        execute: async ({ flightId, addToCalendar }) => {
          if (!userEmail) {
            return JSON.stringify({
              ok: false,
              error: 'Missing approver email. Set APPROVER_EMAIL or sign in with an email address.',
            });
          }
          const available = Array.isArray(flightsData?.flights)
            ? (flightsData.flights as FlightOffer[])
            : Object.values(KNOWN_FLIGHTS);
          const flight =
            available.find((f) => f.id === flightId || f.flightNumber === flightId) ??
            pickRequestedFlight(message, available);
          const started = await startFlightApproval({
            flight,
            userEmail,
            userAccessToken,
            sessionId,
            addToCalendar,
            tracer,
          });
          if (started.pending) {
            pendingApproval = started.pending;
            return JSON.stringify({
              ok: true,
              status: 'pending_phone_approval',
              approvalToken: started.pending.approvalToken,
              priceUsd: flight.priceUsd,
              flight: flight.flightNumber,
            });
          }
          approvalNotDelivered = started.notDelivered ?? null;
          return JSON.stringify({ ok: false, notDelivered: started.notDelivered });
        },
      });

      const conciergeAgent = new Agent({
        name: 'Concierge',
        model: OPENAI_MODEL,
        instructions: [
          'You are Concierge, a careful personal travel and calendar assistant for Northwind Labs.',
          'Always check the person\'s calendar and search flights using your tools before proposing a purchase.',
          'You NEVER purchase a flight silently: always call request_flight_approval so LumoAuth sends a push prompt with the price to the person\'s phone.',
          'If a Token Vault connection is not linked yet, explain clearly and include the linkUrl from the tool output.',
          'Keep answers concise and suitable for a phone screen.',
        ].join(' '),
        tools: [readCalendarTool, searchFlightsTool, requestFlightApprovalTool],
      });

      const result = await run(conciergeAgent, message);
      reply = String(result.finalOutput || 'Done.');
      tokensUsed = Math.max(250, Math.round((message.length + reply.length) * 1.4));
      costUsd = Number((tokensUsed * 0.000003).toFixed(5));
    } else {
      // Deterministic local planner — exercises the exact same LumoAuth, MCP, Token Vault, and push-approval calls.
      const lower = message.toLowerCase();
      const wantsCalendar =
        lower.includes('calendar') || lower.includes('schedule') || lower.includes('friday') || lower.includes('book');
      const wantsZurich = lower.includes('zurich') || lower.includes('zrh') || lower.includes('upgrade');
      const wantsFlights =
        lower.includes('flight') || lower.includes('lisbon') || lower.includes('zurich') || lower.includes('book');
      const wantsBook = lower.includes('book') || lower.includes('buy') || lower.includes('purchase') || lower.includes('upgrade');

      if (wantsCalendar) {
        calendarData = await callMcpTool(delegatedToken, 'list_calendar_events', { day: 'Friday' }, tracer);
      }
      if (wantsFlights) {
        flightsData = await callMcpTool(
          delegatedToken,
          'search_flights',
          { destination: wantsZurich ? 'Zurich' : 'Lisbon', day: 'Friday' },
          tracer,
        );
      }

      const foundFlights = Array.isArray(flightsData?.flights) ? (flightsData.flights as FlightOffer[]) : [];
      const foundEvents = Array.isArray(calendarData?.events)
        ? (calendarData.events as Array<{ title: string; startTime: string; endTime: string }>)
        : [];

      if (wantsBook) {
        if (!userEmail) {
          reply = 'I need your email address to send a phone approval request. Sign in again or set APPROVER_EMAIL.';
        } else {
          const flight = pickRequestedFlight(message, foundFlights);
          const started = await startFlightApproval({
            flight,
            userEmail,
            userAccessToken,
            sessionId,
            addToCalendar: !wantsZurich || lower.includes('calendar'),
            tracer,
          });
          if (started.pending) {
            pendingApproval = started.pending;
            const calendarSummary = foundEvents.length
              ? `Your Friday calendar is clear after ${foundEvents[foundEvents.length - 1].endTime}.`
              : calendarData?.error
                ? `Calendar note: ${String(calendarData.message)}`
                : 'Checked your Friday schedule.';
            reply = `${calendarSummary} I found ${flight.carrier} ${flight.flightNumber} (${flight.origin} -> ${flight.destination}, ${flight.departureTime}) for $${flight.priceUsd} USD. I sent a push approval to your phone — tap Approve to confirm the purchase, or Deny to cancel.`;
          } else if (started.notDelivered) {
            approvalNotDelivered = started.notDelivered;
            reply = `I did not book ${flight.flightNumber} ($${flight.priceUsd} USD) because LumoAuth could not deliver a push prompt to your phone: ${started.notDelivered.message}`;
          }
        }
      } else if (flightsData?.ok && foundFlights.length > 0) {
        const lines = foundFlights
          .map((f) => `${f.carrier} ${f.flightNumber}: ${f.origin} -> ${f.destination} at ${f.departureTime} ($${f.priceUsd} USD)`)
          .join('; ');
        reply = `Here are the Friday flights from your Globex Travel account: ${lines}. Ask me to book one and I will send a push approval to your phone.`;
      } else if (calendarData?.ok) {
        const lines = foundEvents.map((e) => `${e.startTime}-${e.endTime} ${e.title}`).join('; ');
        reply = foundEvents.length
          ? `On Friday your Northwind Calendar has: ${lines}. Your afternoon is open for a flight.`
          : 'Your Friday calendar is open.';
      } else {
        const firstIssue = (calendarData?.message || flightsData?.message || 'Link your Calendar and Travel accounts under Connections first.') as string;
        reply = firstIssue;
      }
    }

    const budget = await reportModelUsage(tokensUsed, costUsd, tracer);

    return res.json({
      ok: true,
      reply,
      calendar: calendarData,
      flights: flightsData,
      pendingApproval: pendingApproval
        ? {
            approvalToken: pendingApproval.approvalToken,
            taskId: pendingApproval.taskId,
            status: pendingApproval.status,
            delivery: pendingApproval.delivery,
            expiresAt: pendingApproval.expiresAt,
            flight: pendingApproval.flight,
            meta: pendingApproval.meta,
          }
        : null,
      approvalNotDelivered,
      budget,
      steps: tracer.all(),
    });
  } catch (error) {
    const status = httpStatusFromError(error, 500);
    return res.status(status).json({
      ok: false,
      error: error instanceof Error ? error.message : String(error),
      steps: tracer.all(),
    });
  }
});

// 5. Poll a pending push approval; once approved, finish booking + add calendar event via Travel MCP
app.get('/approvals/:token/status', async (req, res) => {
  const token = req.params.token;
  const tracer = new FlowTracer();

  try {
    const agent = getLumoAgent();
    const statusResult = await agent.approvals.getStatus(token);
    const pending = pendingBookings.get(token);

    tracer.record({
      title: `Checked push approval status: ${statusResult.status}`,
      state: statusResult.status === 'denied' || statusResult.status === 'expired' ? 'failed' : 'done',
      request: { method: 'GET', url: apiPath(`/agents/me/approvals/${token.slice(0, 10)}.../status`) },
      status: 200,
      note:
        statusResult.status === 'approved'
          ? `Approved on device by user #${statusResult.approvedBy?.userId ?? 'owner'}.`
          : statusResult.status === 'pending'
            ? 'Still waiting for a tap on the LumoAuth mobile app.'
            : `Stopped: request ended with status "${statusResult.status}".`,
      docsHref: DOCS.pushApproval,
    });

    if (!pending) {
      return res.json({
        ok: true,
        approval: statusResult,
        steps: tracer.all(),
      });
    }

    pending.status = statusResult.status;

    if (statusResult.status === 'approved' && !pending.completed) {
      // Complete the purchase + calendar write only after the phone signature is confirmed.
      const delegatedToken = await exchangeDelegatedToken(
        pending.sessionId,
        pending.userAccessToken,
        tracer,
      );
      const booking = await callMcpTool(
        delegatedToken,
        'book_flight',
        { flightId: pending.flight.id, approvalToken: token },
        tracer,
      );
      let calendarEvent: Record<string, unknown> | null = null;
      if (booking.ok !== false && pending.addToCalendar) {
        calendarEvent = await callMcpTool(
          delegatedToken,
          'create_calendar_event',
          {
            title: `Flight ${pending.flight.flightNumber} to ${pending.flight.destinationCity} (${pending.flight.destination})`,
            day: pending.flight.day,
            date: pending.flight.date,
            startTime: pending.flight.departureTime,
            endTime: pending.flight.arrivalTime,
            location: `${pending.flight.origin} -> ${pending.flight.destination}`,
            notes: `Booked by Concierge via Globex Travel (approved on phone).`,
          },
          tracer,
        );
      }
      pending.completed = { booking, calendarEvent };
    }

    if (statusResult.status === 'denied' || statusResult.status === 'expired') {
      pendingBookings.delete(token);
    }

    return res.json({
      ok: true,
      approval: statusResult,
      flight: pending.flight,
      completed: pending.completed ?? null,
      steps: tracer.all(),
    });
  } catch (error) {
    const status = httpStatusFromError(error, 500);
    return res.status(status).json({
      ok: false,
      error: error instanceof Error ? error.message : String(error),
      steps: tracer.all(),
    });
  }
});

// 6. Optional RFC 7591 Dynamic Client Registration fallback endpoint
app.post('/dcr/register', async (_req, res) => {
  const tracer = new FlowTracer();
  const initialAccessToken = process.env.INITIAL_ACCESS_TOKEN || '';
  if (!initialAccessToken) {
    return res.status(400).json({
      ok: false,
      error: 'INITIAL_ACCESS_TOKEN is not set. Run `node seed/seed.mjs --enable-dcr` first.',
    });
  }
  const result = await registerDynamicMcpClient({
    lumoauthUrl: LUMOAUTH_URL,
    orgId: LUMOAUTH_ORG_ID,
    initialAccessToken,
    redirectUri: `${APP_URL.replace(/^http:\/\/localhost/, 'https://concierge.northwind-labs.example')}/api/auth/callback`,
  });
  tracer.record({
    title: result.ok ? 'Registered dynamic OAuth client (RFC 7591)' : 'Dynamic client registration refused',
    state: result.ok ? 'done' : 'failed',
    request: { method: 'POST', url: apiPath('/connect/register') },
    status: result.status,
    note: result.ok ? `Assigned client_id ${result.clientId}.` : undefined,
    error: result.error,
    docsHref: DOCS.dcr,
  });
  return res.status(result.ok ? 201 : result.status).json({ ...result, steps: tracer.all() });
});

app.listen(PORT, () => {
  console.log(`[agent] Concierge agent listening on http://localhost:${PORT}`);
  console.log(`[agent] CIMD metadata document: http://localhost:${PORT}/oauth/client-metadata.json`);
});
