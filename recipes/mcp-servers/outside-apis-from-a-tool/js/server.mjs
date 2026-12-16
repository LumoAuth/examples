// An MCP server on the MCP TypeScript SDK with a tool that reads the issues of
// the person who calls it, at Gitea or GitHub.
//
//   node mcp-servers/outside-apis-from-a-tool/js/server.mjs
//
// It listens on http://localhost:3004/mcp, the resource URI of the registration.
import express from 'express';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { LumoAgent, LumoAuthApiError } from '@lumoauth/agent';
import { lumoAuth } from '@lumoauth/mcp';

// lumoAuth() reads LUMOAUTH_ORG_ID and LUMOAUTH_MCP_SERVER_ID.
const auth = lumoAuth();
await auth.ready();

// The Token Vault answers only to an agent. The server signs in as its own
// agent, with AGENT_CLIENT_ID and AGENT_CLIENT_SECRET. LumoAgent renews the
// token before it expires.
const agent = new LumoAgent();

const connectionId = process.env.CONNECTION_ID;
// The API of the connection. The token of the person goes only to this address.
const issuesUrl = process.env.ISSUES_URL ?? 'https://api.github.com/issues';
const linkPage = `${(process.env.LUMOAUTH_URL ?? 'https://app.lumoauth.dev').replace(/\/+$/, '')}/account/connections`;
const text = (value) => ({ content: [{ type: 'text', text: value }] });

async function myIssues(extra) {
  let account;
  try {
    // The vault reads the person from the verified token of this call, and
    // returns a short-lived token for the linked account of that person.
    const vault = lumoAuth({ agentToken: await agent.getAccessToken() });
    account = await vault.vaultToken(connectionId, extra);
  } catch (error) {
    const code = error instanceof LumoAuthApiError ? error.body?.error : undefined;
    if (['grant_not_found', 'grant_revoked', 'grant_expired', 'refresh_failed'].includes(code)) {
      return text(`Link your account first, under Accounts agents can use: ${linkPage}`);
    }
    throw error;
  }

  // Gitea and GitHub use the same names for the fields of an issue.
  const response = await fetch(issuesUrl, { headers: { ...account.headers(), Accept: 'application/json' } });
  if (!response.ok) throw new Error(`The issues API answered ${response.status}`);
  const issues = (await response.json()).map((i) => `${i.repository.full_name}#${i.number} ${i.title}`);
  return text(issues.join('\n') || 'No open issues.');
}

function buildServer() {
  const server = new McpServer({ name: 'engineering', version: '1.0.0' });
  // A person must stand behind the call: the person, or an agent that acts
  // for the person. An agent that acts for nobody is refused.
  server.registerTool(
    'my_issues',
    { description: 'List the open issues that are assigned to you.' },
    auth.guard('my_issues', myIssues, { users: 'delegated' }),
  );
  return server;
}

const app = express();
app.use(express.json());
app.use(auth.router());
app.post('/mcp', auth.protect(), async (req, res) => {
  const server = buildServer();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on('close', () => {
    transport.close();
    server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
});

app.listen(Number(process.env.PORT ?? 3004));
