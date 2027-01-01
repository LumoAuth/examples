import {
  convertToModelMessages,
  createUIMessageStream,
  createUIMessageStreamResponse,
  isStepCount,
  streamText,
  toUIMessageStream,
  validateUIMessages,
} from 'ai';
import { z } from 'zod';
import { ExchangeRefused, agentTokenForSignedInUser } from '@/lib/acting-for';
import type { ChatMessage, Decision } from '@/lib/decisions';
import { agent } from '@/lib/lumoauth';
import { chatModel } from '@/lib/model';
import { guardedToolsFor, toolsFor } from '@/lib/tools';
import { requireUser } from '@/lib/user';

const SYSTEM = [
  'You are the billing agent of this example application.',
  'Use the tools to do what the user asks. Every tool works for the signed-in user only.',
  'When a tool call is blocked or refused, do not call that tool again. Say that it did not run, and why.',
].join(' ');

const decisionSchema = z.object({
  tool: z.string(),
  status: z.enum(['allowed', 'blocked', 'waiting', 'approved', 'refused', 'expired']),
  asked: z.boolean(),
  reason: z.string(),
  message: z.string(),
  capability: z.string(),
  risk: z.string(),
  approvalUrl: z.string().nullable(),
});

/** A link of the page must be a web address. */
function webAddress(value: string | null): string | null {
  if (value === null || !URL.canParse(value)) return null;
  return ['https:', 'http:'].includes(new URL(value).protocol) ? value : null;
}

/**
 * The conversation with the agent. The user is signed in with your identity
 * provider. The agent first gets its token for that user from LumoAuth. Then
 * the model chooses the tool calls, and each call goes through LumoAuth Guard
 * before the tool runs. The Guard's answer goes to the page as a
 * `data-decision` part, next to the text of the model.
 */
export async function POST(request: Request) {
  const user = await requireUser(request);
  if (user instanceof Response) return user;

  if (agent.enrollment === null) {
    return Response.json(
      { error: 'agent_not_registered', reason: 'Run `npx lumoauth init --act-for-users` in the project folder, and start the application again.' },
      { status: 503 },
    );
  }

  // The agent's token for this user. Without it the agent does nothing for the user.
  let acting;
  try {
    acting = await agentTokenForSignedInUser();
  } catch (error) {
    if (!(error instanceof ExchangeRefused)) throw error;
    return Response.json({ error: 'token_for_user_refused', code: error.code, reason: error.reason, help: error.help }, { status: 403 });
  }
  if (!acting) return Response.json({ error: 'sign_in_required' }, { status: 401 });
  const tools = toolsFor(acting.facts);

  let messages: ChatMessage[];
  try {
    const body = (await request.json()) as { messages?: unknown };
    // The messages come from the browser: check them before the model reads them.
    messages = await validateUIMessages<ChatMessage>({ messages: body.messages, tools, dataSchemas: { decision: decisionSchema } });
  } catch {
    return Response.json({ error: 'invalid_request' }, { status: 400 });
  }

  const modelMessages = await convertToModelMessages(messages, { tools });
  const { model } = chatModel();
  const { facts } = acting;

  const stream = createUIMessageStream<ChatMessage>({
    execute: ({ writer }) => {
      // One row of the page for each tool call. A call that asks a person
      // reports twice: `waiting` with the link, then the answer.
      const rows = new Map<string, Decision>();
      let count = 0;

      const result = streamText({
        model,
        system: SYSTEM,
        messages: modelMessages,
        stopWhen: isStepCount(8),
        tools: guardedToolsFor(facts, (decision) => {
          const id = decision.toolCallId ?? `decision-${++count}`;
          const earlier = rows.get(id);
          const row: Decision = {
            tool: decision.tool,
            status: decision.status,
            asked: decision.status === 'waiting' || earlier?.asked === true,
            reason: decision.reason,
            message: decision.message,
            capability: decision.capability,
            risk: decision.risk,
            approvalUrl: webAddress(decision.approvalUrl) ?? earlier?.approvalUrl ?? null,
          };
          rows.set(id, row);
          // The same id replaces the earlier part, so the row changes in place.
          writer.write({ type: 'data-decision', id, data: row });
        }),
      });
      writer.merge(toUIMessageStream({ stream: result.stream }));
    },
    // The browser gets a short sentence, never the text of an internal error.
    onError: () => 'The agent could not finish. See the terminal of the server.',
  });

  return createUIMessageStreamResponse({ stream });
}
