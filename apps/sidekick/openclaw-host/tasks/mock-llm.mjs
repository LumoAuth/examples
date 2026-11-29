// Minimal OpenAI-compatible chat-completions server for scripted OpenClaw turns.
// Reads the next scripted tool call(s) from $TOOL_CALL_FILE so the Sidekick
// walkthrough runs reproducibly without requiring a hosted LLM API key.
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';

const port = Number(process.env.PORT ?? 47321);
const logPath = process.env.LOG ?? '/tmp/sidekick-mock-llm.log';

function scriptedCalls() {
  const file = process.env.TOOL_CALL_FILE;
  const fallback = '{"name":"read","arguments":{"path":"notes.md"}}';
  const raw = file && existsSync(file) ? readFileSync(file, 'utf8') : (process.env.TOOL_CALL ?? fallback);
  const parsed = JSON.parse(raw);
  return Array.isArray(parsed) ? parsed : [parsed];
}

function asText(content) {
  return typeof content === 'string' ? content : JSON.stringify(content);
}

createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8');

  let body = {};
  try {
    body = raw ? JSON.parse(raw) : {};
  } catch {
    body = {};
  }

  appendFileSync(logPath, `${new Date().toISOString()} ${req.method} ${req.url} (${raw.length} bytes)\n`);

  if (req.method === 'GET' && req.url?.startsWith('/v1/models')) {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ object: 'list', data: [{ id: 'mock-1', object: 'model' }] }));
    return;
  }

  const messages = Array.isArray(body.messages) ? body.messages : [];
  let turnStart = messages.length;
  while (turnStart > 0 && messages[turnStart - 1].role !== 'user') turnStart--;
  const toolResults = messages.slice(turnStart).filter((m) => m.role === 'tool');

  const calls = scriptedCalls();
  let message;
  let finishReason;
  if (toolResults.length >= calls.length) {
    message = {
      role: 'assistant',
      content: toolResults.map((r, i) => `TOOL RESULT[${i + 1}] >>> ${asText(r.content)}`).join('\n'),
    };
    finishReason = 'stop';
  } else {
    const nextCall = calls[toolResults.length];
    message = {
      role: 'assistant',
      content: null,
      tool_calls: [
        {
          id: `call_${Date.now()}_${toolResults.length}`,
          type: 'function',
          function: {
            name: nextCall.name,
            arguments: JSON.stringify(nextCall.arguments ?? {}),
          },
        },
      ],
    };
    finishReason = 'tool_calls';
  }

  const usage = { prompt_tokens: 18, completion_tokens: 9, total_tokens: 27 };
  if (body.stream) {
    res.setHeader('Content-Type', 'text/event-stream');
    const base = {
      id: 'chatcmpl-sidekick',
      object: 'chat.completion.chunk',
      created: Math.floor(Date.now() / 1000),
      model: body.model ?? 'mock-1',
    };
    const delta = message.tool_calls
      ? { role: 'assistant', tool_calls: message.tool_calls.map((t, index) => ({ index, ...t })) }
      : { role: 'assistant', content: message.content };
    res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta, finish_reason: null }] })}\n\n`);
    res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: {}, finish_reason: finishReason }], usage })}\n\n`);
    res.end('data: [DONE]\n\n');
    return;
  }

  res.setHeader('Content-Type', 'application/json');
  res.end(
    JSON.stringify({
      id: 'chatcmpl-sidekick',
      object: 'chat.completion',
      created: Math.floor(Date.now() / 1000),
      model: body.model ?? 'mock-1',
      choices: [{ index: 0, message, finish_reason: finishReason }],
      usage,
    }),
  );
}).listen(port, '127.0.0.1', () => {
  console.log(`Sidekick mock model listening on http://127.0.0.1:${port}/v1`);
});
