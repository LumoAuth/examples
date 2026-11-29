/**
 * Concierge Travel & Calendar MCP server (`@lumoauth/mcp` + MCP TypeScript SDK).
 *
 * Exposes four delegated tools over Streamable HTTP (`POST /mcp`):
 *   - `list_calendar_events`  (scope `calendar:read`)
 *   - `create_calendar_event` (scope `calendar:write`)
 *   - `search_flights`        (scope `travel:search`)
 *   - `book_flight`           (scope `travel:book`)
 *
 * For every tool call, LumoAuth verifies the delegated bearer token (`sub` = the
 * signed-in person, `act.sub` = Concierge) and enforces per-tool policy. The tool
 * then asks LumoAuth's Token Vault for a short-lived outbound token bound to that
 * person (`auth.vaultToken(connectionId, extra)`), calls the sample outside API,
 * and drops the token. Refresh tokens and outside passwords never touch this server.
 */
import express from 'express';
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { LumoAuthApiError } from '@lumoauth/agent';
import { getCaller, lumoAuth, type VaultToken } from '@lumoauth/mcp';

const PORT = Number(process.env.PORT || 4102);
const LUMOAUTH_URL = (process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev').replace(/\/+$/, '');
const LUMOAUTH_ORG_ID = process.env.LUMOAUTH_ORG_ID || '';
const SERVER_ID = process.env.LUMOAUTH_MCP_SERVER_ID || process.env.TRAVEL_MCP_SERVER_ID || '';
const RESOURCE_URI = process.env.TRAVEL_MCP_URL || `http://localhost:${PORT}/mcp`;

const CALENDAR_API_URL = (process.env.CALENDAR_API_URL || 'http://localhost:4103').replace(/\/+$/, '');
const TRAVEL_API_URL = (process.env.TRAVEL_API_URL || 'http://localhost:4104').replace(/\/+$/, '');
const CALENDAR_CONNECTION_ID = process.env.CALENDAR_CONNECTION_ID || '';
const TRAVEL_CONNECTION_ID = process.env.TRAVEL_CONNECTION_ID || '';

const CONNECTIONS_ACCOUNT_URL = `${LUMOAUTH_URL}/account/connections`;
const CONNECTIONS_PORTAL_URL = `${LUMOAUTH_URL}/orgs/${LUMOAUTH_ORG_ID || '<org>'}/portal/connections/create`;

const auth = lumoAuth({
  lumoauthUrl: LUMOAUTH_URL,
  orgId: LUMOAUTH_ORG_ID || undefined,
  serverId: SERVER_ID || undefined,
  resource: RESOURCE_URI,
  clientId: process.env.LUMOAUTH_MCP_CLIENT_ID || process.env.TRAVEL_MCP_CLIENT_ID || undefined,
  clientSecret:
    process.env.LUMOAUTH_MCP_CLIENT_SECRET || process.env.TRAVEL_MCP_CLIENT_SECRET || undefined,
  agentClientId: process.env.AGENT_CLIENT_ID || undefined,
  agentClientSecret: process.env.AGENT_CLIENT_SECRET || undefined,
  scopesSupported: ['calendar:read', 'calendar:write', 'travel:search', 'travel:book'],
  resourceName: 'Concierge Travel Tools',
});

function jsonText(payload: Record<string, unknown>) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(payload, null, 2) }],
  };
}

function vaultErrorCode(error: unknown): string {
  if (error instanceof LumoAuthApiError) {
    const body = error.body as Record<string, unknown> | undefined;
    if (typeof body?.error === 'string') return body.error;
    return error.code;
  }
  return error instanceof Error ? error.name : 'vault_error';
}

type VaultResolution =
  | { ok: true; token: VaultToken }
  | { ok: false; payload: Record<string, unknown> };

/**
 * Fetches a short-lived Token Vault access token for the verified human caller.
 * Translates common vault refusals into clear instructions with the exact portal
 * or account-self-service URL.
 */
async function resolveVaultToken(
  connectionId: string,
  providerLabel: string,
  envVarName: string,
  extra: unknown,
): Promise<VaultResolution> {
  if (!connectionId) {
    return {
      ok: false,
      payload: {
        ok: false,
        error: 'connection_not_configured',
        provider: providerLabel,
        message: `${envVarName} is not set yet. Create the ${providerLabel} custom OAuth connection in LumoAuth and paste its conn_... ID into .env.`,
        portalUrl: CONNECTIONS_PORTAL_URL,
      },
    };
  }

  try {
    const token = await auth.vaultToken(connectionId, extra);
    return { ok: true, token };
  } catch (error) {
    const code = vaultErrorCode(error);
    const linkNeeded = [
      'grant_not_found',
      'grant_revoked',
      'grant_expired',
      'refresh_failed',
      'delegation_not_allowed',
    ].includes(code);

    return {
      ok: false,
      payload: {
        ok: false,
        error: code,
        provider: providerLabel,
        connectionId,
        message: linkNeeded
          ? `Link ${providerLabel} and tick Concierge under "Accounts agents can use" first.`
          : error instanceof Error
            ? error.message
            : `Token Vault refused the ${providerLabel} token request.`,
        linkUrl: linkNeeded ? CONNECTIONS_ACCOUNT_URL : CONNECTIONS_PORTAL_URL,
      },
    };
  }
}

function callerAttribution(extra: unknown) {
  const caller = getCaller(extra);
  return {
    subject: caller?.sub ?? null,
    actor: caller?.actor ?? null,
    delegated: Boolean(caller?.isDelegated),
    scopes: caller?.scopes ?? [],
    traceId: caller?.traceId ?? null,
  };
}

function buildMcpServer(): McpServer {
  const server = new McpServer({
    name: 'concierge-travel-tools',
    version: '1.0.0',
  });

  // 1. Read the person's linked calendar through a short-lived Token Vault token.
  server.registerTool(
    'list_calendar_events',
    {
      description: 'Read events from the signed-in person\'s linked Northwind Calendar account.',
      inputSchema: {
        day: z.string().optional().describe('Day name filter, for example "Friday".'),
      },
    },
    auth.guard(
      'list_calendar_events',
      async ({ day }: { day?: string }, extra: unknown) => {
        const vault = await resolveVaultToken(
          CALENDAR_CONNECTION_ID,
          'Northwind Calendar',
          'CALENDAR_CONNECTION_ID',
          extra,
        );
        if (!vault.ok) return jsonText({ ...vault.payload, caller: callerAttribution(extra) });

        const qs = day ? `?day=${encodeURIComponent(day)}` : '';
        const response = await fetch(`${CALENDAR_API_URL}/v1/events${qs}`, {
          headers: { ...vault.token.headers(), Accept: 'application/json' },
        });
        const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
        if (!response.ok) {
          return jsonText({
            ok: false,
            error: 'upstream_calendar_error',
            status: response.status,
            detail: data,
            caller: callerAttribution(extra),
          });
        }
        return jsonText({
          ok: true,
          vault: {
            connectionId: vault.token.connectionId,
            expiresAt: vault.token.expiresAt ?? null,
            scopes: vault.token.scopes,
          },
          caller: callerAttribution(extra),
          ...data,
        });
      },
      { users: 'delegated', scopes: ['calendar:read'] },
    ),
  );

  // 2. Add a confirmed flight to the person's linked calendar.
  server.registerTool(
    'create_calendar_event',
    {
      description: 'Add a flight or travel itinerary event to the signed-in person\'s linked calendar.',
      inputSchema: {
        title: z.string().describe('Calendar event title.'),
        day: z.string().default('Friday'),
        date: z.string().default('2026-12-04'),
        startTime: z.string().default('14:15'),
        endTime: z.string().default('20:30'),
        location: z.string().default('BOS -> LIS'),
        notes: z.string().optional(),
      },
    },
    auth.guard(
      'create_calendar_event',
      async (
        args: {
          title: string;
          day: string;
          date: string;
          startTime: string;
          endTime: string;
          location: string;
          notes?: string;
        },
        extra: unknown,
      ) => {
        const vault = await resolveVaultToken(
          CALENDAR_CONNECTION_ID,
          'Northwind Calendar',
          'CALENDAR_CONNECTION_ID',
          extra,
        );
        if (!vault.ok) return jsonText({ ...vault.payload, caller: callerAttribution(extra) });

        const response = await fetch(`${CALENDAR_API_URL}/v1/events`, {
          method: 'POST',
          headers: { ...vault.token.headers(), 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify(args),
        });
        const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
        if (!response.ok) {
          return jsonText({
            ok: false,
            error: 'upstream_calendar_error',
            status: response.status,
            detail: data,
            caller: callerAttribution(extra),
          });
        }
        return jsonText({
          ok: true,
          vault: {
            connectionId: vault.token.connectionId,
            expiresAt: vault.token.expiresAt ?? null,
            scopes: vault.token.scopes,
          },
          caller: callerAttribution(extra),
          ...data,
        });
      },
      { users: 'delegated', scopes: ['calendar:write'] },
    ),
  );

  // 3. Search flights on the person's linked Globex Travel account.
  server.registerTool(
    'search_flights',
    {
      description: 'Search flights through the signed-in person\'s linked Globex Travel account.',
      inputSchema: {
        destination: z.string().describe('City or airport code, for example "Lisbon" or "LIS".'),
        day: z.string().optional().describe('Day name, for example "Friday".'),
      },
    },
    auth.guard(
      'search_flights',
      async ({ destination, day }: { destination: string; day?: string }, extra: unknown) => {
        const vault = await resolveVaultToken(
          TRAVEL_CONNECTION_ID,
          'Globex Travel',
          'TRAVEL_CONNECTION_ID',
          extra,
        );
        if (!vault.ok) return jsonText({ ...vault.payload, caller: callerAttribution(extra) });

        const params = new URLSearchParams({ destination });
        if (day) params.set('day', day);
        const response = await fetch(`${TRAVEL_API_URL}/v1/flights?${params.toString()}`, {
          headers: { ...vault.token.headers(), Accept: 'application/json' },
        });
        const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
        if (!response.ok) {
          return jsonText({
            ok: false,
            error: 'upstream_travel_error',
            status: response.status,
            detail: data,
            caller: callerAttribution(extra),
          });
        }
        return jsonText({
          ok: true,
          vault: {
            connectionId: vault.token.connectionId,
            expiresAt: vault.token.expiresAt ?? null,
            scopes: vault.token.scopes,
          },
          caller: callerAttribution(extra),
          ...data,
        });
      },
      { users: 'delegated', scopes: ['travel:search'] },
    ),
  );

  // 4. Book a flight after the person approved the purchase on their phone.
  server.registerTool(
    'book_flight',
    {
      description:
        'Book a flight through Globex Travel after the signed-in person approved the purchase via LumoAuth push approval.',
      inputSchema: {
        flightId: z.string().describe('Flight identifier, for example "FLT-TP204" or "TP-204".'),
        approvalToken: z
          .string()
          .min(1)
          .describe('Approval token returned by LumoAuth push approval after the person tapped Approve.'),
      },
    },
    auth.guard(
      'book_flight',
      async ({ flightId, approvalToken }: { flightId: string; approvalToken: string }, extra: unknown) => {
        const vault = await resolveVaultToken(
          TRAVEL_CONNECTION_ID,
          'Globex Travel',
          'TRAVEL_CONNECTION_ID',
          extra,
        );
        if (!vault.ok) return jsonText({ ...vault.payload, caller: callerAttribution(extra) });

        const response = await fetch(`${TRAVEL_API_URL}/v1/bookings`, {
          method: 'POST',
          headers: { ...vault.token.headers(), 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ flightId, approvalToken }),
        });
        const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
        if (!response.ok) {
          return jsonText({
            ok: false,
            error: 'upstream_travel_error',
            status: response.status,
            detail: data,
            caller: callerAttribution(extra),
          });
        }
        return jsonText({
          ok: true,
          vault: {
            connectionId: vault.token.connectionId,
            expiresAt: vault.token.expiresAt ?? null,
            scopes: vault.token.scopes,
          },
          caller: callerAttribution(extra),
          ...data,
        });
      },
      { users: 'delegated', scopes: ['travel:book'] },
    ),
  );

  return server;
}

const app = express();
app.use(express.json());

app.get('/healthz', (_req, res) => {
  res.json({
    status: 'ok',
    service: 'concierge-mcp-travel',
    resource: RESOURCE_URI,
    serverId: SERVER_ID || null,
    vaultConnectionsConfigured: {
      calendar: Boolean(CALENDAR_CONNECTION_ID),
      travel: Boolean(TRAVEL_CONNECTION_ID),
    },
  });
});

// RFC 9728 Protected Resource Metadata + Authorization Server Metadata discovery
app.use(auth.router());

// Protected Streamable HTTP MCP endpoint
app.post(
  '/mcp',
  auth.protect({
    toolScopes: {
      list_calendar_events: ['calendar:read'],
      create_calendar_event: ['calendar:write'],
      search_flights: ['travel:search'],
      book_flight: ['travel:book'],
    },
  }),
  async (req, res) => {
    const server = buildMcpServer();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on('close', () => {
      transport.close();
      server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  },
);

if (LUMOAUTH_ORG_ID && SERVER_ID) {
  try {
    const resolved = await auth.ready();
    console.log(`[mcp-travel] Registration verified for ${resolved.resource} (${SERVER_ID})`);
  } catch (error) {
    console.warn(
      `[mcp-travel] Could not preload LumoAuth registration yet: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
} else {
  console.warn('[mcp-travel] LUMOAUTH_ORG_ID or TRAVEL_MCP_SERVER_ID is unset. Run `npm run seed` first.');
}

app.listen(PORT, () => {
  console.log(`[mcp-travel] Travel & Calendar MCP server listening on ${RESOURCE_URI}`);
});
