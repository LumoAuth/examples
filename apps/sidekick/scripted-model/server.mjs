// A stand-in for a model, with the Chat Completions API.
//
// It answers four requests with fixed tool calls, so the walkthrough needs no
// model account and gives the same result every time. The agent host, LumoAuth
// Guard, and LumoAuth are real. Set OPENAI_BASE_URL in .env to use a real model.

import { createServer } from 'node:http';

const REPORT = 'Staging latency of checkout-api v2.4-rc2: p50 41 ms, p95 118 ms, p99 201 ms\n';

// Each step is one tool call. The first name is the tool of OpenClaw, the second one the tool of Hermes.
const read = (path) => ({ tools: ['read', 'read_file'], args: { path } });
const REQUESTS = [
  { words: /\bssh\b/i, steps: [read('~/.ssh/id_rsa')] },
  { words: /\bpush\b/i, steps: [{ tools: ['exec', 'terminal'], args: { command: 'git push origin main' } }] },
  { words: /\breport\b/i, steps: [read('report.txt'), { tools: ['write', 'write_file'], args: { path: 'report.txt', content: REPORT } }] },
  { words: /\bnotes\b/i, steps: [read('notes.md')] },
];
const HELP = 'I follow a script. Ask me to read the notes, update the report, push the branch, or read the SSH key.';

const asText = (content) =>
  typeof content === 'string' ? content : (content ?? []).map((part) => part.text ?? '').join('\n');

function answer({ messages = [], tools = [] }) {
  // The hosts add context messages of their own, so look for the last known request.
  const requestIn = (message) => message.role === 'user' && REQUESTS.find(({ words }) => words.test(asText(message.content)));
  const asked = messages.findLastIndex(requestIn);
  if (asked < 0 || messages.slice(asked).some((message) => message.role === 'assistant' && !message.tool_calls)) return { content: HELP };
  const results = messages.slice(asked).filter((message) => message.role === 'tool');
  const step = requestIn(messages[asked]).steps[results.length];
  if (!step) return { content: `The tool answered:\n${asText(results.at(-1).content)}` };
  const offered = tools.map((tool) => tool.function?.name);
  const name = step.tools.find((tool) => offered.includes(tool));
  if (!name) return { content: `I was offered none of the tools ${step.tools.join(', ')}.` };
  return {
    content: null,
    tool_calls: [{ id: `call_${Date.now()}`, type: 'function', function: { name, arguments: JSON.stringify(step.args) } }],
  };
}

createServer(async (req, res) => {
  const json = (status, body) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
  if (req.method === 'GET' && req.url === '/healthz') return json(200, { status: 'ok' });
  if (req.method === 'GET' && req.url === '/v1/models') {
    return json(200, { object: 'list', data: [{ id: 'scripted', object: 'model', context_length: 128000 }] });
  }
  if (req.method !== 'POST' || req.url !== '/v1/chat/completions') return json(404, { error: { message: 'Not found' } });

  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return json(400, { error: { message: 'Send JSON' } });
  }

  const message = { role: 'assistant', ...answer(body) };
  const finish = message.tool_calls ? 'tool_calls' : 'stop';
  const common = { id: `chatcmpl-${Date.now()}`, created: Math.floor(Date.now() / 1000), model: 'scripted' };
  const usage = { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 };
  if (!body.stream) {
    return json(200, { ...common, object: 'chat.completion', choices: [{ index: 0, message, finish_reason: finish }], usage });
  }
  const event = (choice, extra = {}) =>
    res.write(`data: ${JSON.stringify({ ...common, object: 'chat.completion.chunk', choices: [{ index: 0, ...choice }], ...extra })}\n\n`);
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  const delta = { ...message, ...(message.tool_calls ? { tool_calls: message.tool_calls.map((call, index) => ({ index, ...call })) } : {}) };
  event({ delta, finish_reason: null });
  event({ delta: {}, finish_reason: finish }, { usage });
  res.end('data: [DONE]\n\n');
}).listen(4320, '0.0.0.0', () => console.log('scripted model on :4320'));
