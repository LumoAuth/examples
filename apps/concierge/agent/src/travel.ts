/** Calls the calendar and travel tools over MCP (Streamable HTTP) with the token of one person. */
import { randomUUID } from 'node:crypto';
import { DOCS, claimsOf, type FlowTracer } from './tracer.js';

const TRAVEL_MCP_URL = process.env.TRAVEL_MCP_URL || 'http://localhost:4102/mcp';

export interface Flight {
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
  priceUsd: number;
}

export interface CalendarEvent {
  title: string;
  day: string;
  date: string;
  startTime: string;
  endTime: string;
}

/** What a tool answers. `ok` is false for a refusal, and `message` says why. */
export interface ToolAnswer {
  ok: boolean;
  error?: string;
  message?: string;
  linkUrl?: string;
  events?: CalendarEvent[];
  flights?: Flight[];
  booking?: { pnr: string; flight: Flight };
  /** The approval that is missing, in the form that LumoAuth takes. */
  authorization_details_hint?: { type: string; actions: string[]; identifier: string };
}

export async function callTool(
  tool: string,
  args: Record<string, unknown>,
  token: string,
  tracer: FlowTracer,
  approvalToken?: string,
): Promise<ToolAnswer> {
  const request = { method: 'POST', url: `${TRAVEL_MCP_URL} (${tool})` };
  const response = await fetch(TRAVEL_MCP_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...(approvalToken ? { 'X-LumoAuth-Jit-Token': approvalToken } : {}),
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: randomUUID(),
      method: 'tools/call',
      params: { name: tool, arguments: args },
    }),
  });

  const answer = readAnswer(await response.text());
  const missingApproval = Boolean(answer.authorization_details_hint);
  tracer.record({
    title: answer.ok
      ? `The travel tools ran ${tool}`
      : missingApproval
        ? `The travel tools refused ${tool}: your approval is missing`
        : `The travel tools refused ${tool}`,
    state: answer.ok ? 'done' : missingApproval ? 'pending' : 'failed',
    request,
    status: response.status,
    note: answer.ok
      ? 'The server got a short-lived token of your linked account from the Token Vault for this call.'
      : missingApproval
        ? `Needed: ${answer.authorization_details_hint?.identifier}`
        : undefined,
    error: answer.ok || missingApproval ? undefined : answer.message,
    claims: approvalToken ? claimsOf(approvalToken) : undefined,
    docsHref: missingApproval || approvalToken ? DOCS.jit : answer.ok ? DOCS.tokenVault : DOCS.mcpServer,
  });
  return answer;
}

/** The answer is JSON or one server-sent event, and the tool puts its result into a text part. */
function readAnswer(body: string): ToolAnswer {
  try {
    const data = body.split(/\r?\n/).filter((line) => line.startsWith('data:')).pop()?.slice(5) ?? body;
    const message = JSON.parse(data) as {
      error?: { message?: string } | string;
      error_description?: string;
      result?: { content?: Array<{ text?: string }> };
    };
    const text = message.result?.content?.[0]?.text;
    if (text) return JSON.parse(text) as ToolAnswer;
    const reason = typeof message.error === 'object' ? message.error.message : message.error_description;
    return { ok: false, error: 'mcp_error', message: reason ?? 'The travel tools refused the call.' };
  } catch {
    return { ok: false, error: 'mcp_error', message: 'The travel tools sent no answer that Concierge can read.' };
  }
}
