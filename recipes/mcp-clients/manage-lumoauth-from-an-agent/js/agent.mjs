// A small agent: a model manages applications through the LumoAuth MCP server.
// The program asks you before each change, and LumoAuth decides in any case.
//
//   node mcp-clients/manage-lumoauth-from-an-agent/js/agent.mjs
//
// Any server with the OpenAI Responses API works as the model, a local one too.
import { createInterface } from 'node:readline/promises';
import { connect } from './connect.mjs';

const modelUrl = `${process.env.OPENAI_BASE_URL ?? 'https://api.openai.com/v1'}/responses`;
const model = process.env.OPENAI_MODEL ?? 'gpt-6-luna';
const task =
  process.argv[2] ??
  'Create a public application named "Northwind admin" with the redirect URI ' +
    'http://localhost:3000/auth/callback, unless it exists. Then give me its client ID.';

const client = await connect('Small agent');
const terminal = createInterface({ input: process.stdin, output: process.stdout });

// The model sees three of the tools. A short list keeps the requests small.
const offered = ['whoami', 'list_applications', 'create_application'];
const tools = (await client.listTools()).tools.filter((tool) => offered.includes(tool.name));

// The conversation: the task, then the calls of the model and their results.
const input = [{ role: 'user', content: task }];

// A limit on the rounds, so that a confused model stops.
for (let round = 0; round < 8; round++) {
  const response = await fetch(modelUrl, {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      instructions: 'You manage a LumoAuth organization with tools. Call whoami first. Answer in one sentence.',
      input,
      // Not strict: most fields of these tools are optional.
      tools: tools.map(({ name, description, inputSchema }) => ({
        type: 'function',
        name,
        description,
        parameters: inputSchema,
        strict: false,
      })),
      // The provider stores nothing, so the program sends the reasoning back.
      store: false,
      include: ['reasoning.encrypted_content'],
    }),
  });
  if (!response.ok) throw new Error(`The model answered ${response.status}: ${await response.text()}`);
  const { output } = await response.json();
  input.push(...output);
  const calls = output.filter((item) => item.type === 'function_call');
  if (!calls.length) {
    const parts = output.filter((item) => item.type === 'message').flatMap((item) => item.content);
    console.log(`agent: ${parts.map((part) => part.text ?? part.refusal).join('')}`);
    break;
  }
  for (const call of calls) {
    input.push({ type: 'function_call_output', call_id: call.call_id, output: await run(call) });
  }
}
terminal.close();
await client.close();

async function run({ name, arguments: text }) {
  console.log(`tool: ${name} ${text}`);
  // Only the tools that the server marks as read-only run without a question.
  const readOnly = tools.find((tool) => tool.name === name)?.annotations?.readOnlyHint === true;
  if (!readOnly && (await terminal.question('Allow this change? (y/n) ')).trim() !== 'y') {
    return 'The person refused this change.';
  }
  try {
    const result = await client.callTool({ name, arguments: JSON.parse(text || '{}') });
    // A new confidential application has a secret. The model must not get it.
    return JSON.stringify(result.structuredContent ?? result.content, (key, value) =>
      /secret$/i.test(key) && value ? '(hidden)' : value,
    );
  } catch (error) {
    console.log(`LumoAuth refused ${name} (${error.code ?? error.message})`);
    return `Refused: ${error.message}`;
  }
}
