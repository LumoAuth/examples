"""An MCP server on FastMCP that asks LumoAuth, for each tool, whether the
caller may run it.

    python mcp-servers/per-tool-authorization/python/server.py

It listens on http://localhost:3002/mcp, the resource URI of the registration.
"""

import os

from fastmcp import FastMCP
from lumoauth_fastmcp import LumoAuthProvider

# Besides the organization and the server ID, the provider reads
# LUMOAUTH_MCP_CLIENT_ID and LUMOAUTH_MCP_CLIENT_SECRET: the application of
# the server itself.
auth = LumoAuthProvider()

# tool_policy() covers every tool of the server. It removes from the list the
# tools that the caller may not run, and it refuses calls to them. LumoAuth
# decides. The package keeps a decision for 30 seconds.
mcp = FastMCP("Invoices", auth=auth, middleware=[auth.tool_policy()])


@mcp.tool
def list_invoices() -> list[dict]:
    """List the invoices."""
    return [{"id": "INV-1001", "customer": "Northwind Labs", "amount": 1200}]


@mcp.tool
def refund(invoice_id: str) -> str:
    """Refund one invoice."""
    return f"Refunded {invoice_id}"


@mcp.tool
def delete_invoice(invoice_id: str) -> str:
    """Delete one invoice."""
    return f"Deleted {invoice_id}"


if __name__ == "__main__":
    mcp.run(transport="http", port=int(os.environ.get("PORT", "3002")))
