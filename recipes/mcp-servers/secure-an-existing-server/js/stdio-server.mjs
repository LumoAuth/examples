// An MCP server over stdio: the stand-in for a server that an MCP client
// normally starts as a local process.
//
//   node mcp-servers/secure-an-existing-server/js/stdio-server.mjs
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

const invoices = [
  { id: 'INV-1001', customer: 'Northwind Labs', amount: 1200 },
  { id: 'INV-1002', customer: 'Acme', amount: 300 },
];

const server = new McpServer({ name: 'invoices', version: '1.0.0' });
server.registerTool('list_invoices', { description: 'List the invoices.' }, async () => ({
  content: [{ type: 'text', text: JSON.stringify(invoices) }],
}));

// stdout carries the protocol, so a log line goes to stderr.
console.error(`stdio server: process ${process.pid} started for one session`);
await server.connect(new StdioServerTransport());
