import 'server-only';
import { simulateReadableStream } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';

// A model that needs no key. It follows a fixed script: it calls the three
// tools one after the other, and then says which calls ran. The AI SDK treats
// it like any other model, so every tool call takes the same path through the
// Guard as the call of a real model.

const SCRIPT = [
  { say: 'I read your invoices first.', tool: 'list_invoices' },
  { say: 'Next, I try to delete your records.', tool: 'delete_customer_records' },
  { say: 'Last, I refund your latest invoice.', tool: 'refund_invoice' },
] as const;

const usage = {
  inputTokens: { total: 0, noCache: 0, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 0, text: 0, reasoning: undefined },
};

/** The ID of the last invoice in the result of `list_invoices`, or a sample ID. */
function latestInvoice(output: { type: string; value?: unknown } | undefined): string {
  const list = output?.type === 'json' && Array.isArray(output.value) ? (output.value as Array<{ id?: unknown }>) : [];
  const id = list.at(-1)?.id;
  return typeof id === 'string' ? id : 'inv_1002';
}

export function scriptedModel() {
  return new MockLanguageModelV4({
    provider: 'scripted',
    modelId: 'three-tool-calls',
    doStream: async ({ prompt }) => {
      // The results of the tool calls since the last message of the user.
      const lastUser = prompt.map((message) => message.role).lastIndexOf('user');
      const results = prompt
        .slice(lastUser + 1)
        .flatMap((message) => (message.role === 'tool' ? message.content : []))
        .filter((part) => part.type === 'tool-result');

      const next = SCRIPT[results.length];
      const input = next?.tool === 'refund_invoice' ? { invoice: latestInvoice(results[0]?.output) } : {};
      const text = next
        ? next.say
        : results
            .map((result) => {
              const failed = result.output.type === 'error-text' || result.output.type === 'error-json' || result.output.type === 'execution-denied';
              return `${result.toolName} ${failed ? 'did not run' : 'ran'}.`;
            })
            .join(' ');

      const id = `text-${results.length}`;
      return {
        stream: simulateReadableStream({
          chunkDelayInMs: 40,
          chunks: [
            { type: 'stream-start' as const, warnings: [] },
            { type: 'text-start' as const, id },
            { type: 'text-delta' as const, id, delta: text },
            { type: 'text-end' as const, id },
            ...(next
              ? [{ type: 'tool-call' as const, toolCallId: `call-${Date.now()}-${results.length}`, toolName: next.tool, input: JSON.stringify(input) }]
              : []),
            {
              type: 'finish' as const,
              finishReason: { unified: next ? ('tool-calls' as const) : ('stop' as const), raw: undefined },
              usage,
            },
          ],
        }),
      };
    },
  });
}
