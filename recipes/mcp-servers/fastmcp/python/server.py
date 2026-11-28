"""An MCP server on FastMCP that accepts only tokens from LumoAuth.

    python mcp-servers/fastmcp/python/server.py

It listens on http://localhost:3000/mcp, the resource URI of the registration.
"""

import os

from fastmcp import FastMCP
from lumoauth_fastmcp import LumoAuthProvider, current_caller, require_scopes

# The provider reads LUMOAUTH_ORG_ID and LUMOAUTH_MCP_SERVER_ID. At start it
# reads the registration from LumoAuth: the resource URI, the basic scopes and
# the DPoP switch. It then serves the metadata document, answers a request
# without a token with a challenge, and verifies each token.
mcp = FastMCP("Invoices", auth=LumoAuthProvider())

INVOICES = [
    {"id": "INV-1001", "customer": "Northwind Labs", "amount": 1200},
    {"id": "INV-1002", "customer": "Acme", "amount": 300},
]


@mcp.tool
def whoami() -> str:
    """Say who is calling."""
    caller = current_caller()
    if caller.is_delegated:
        return f"agent {caller.actor} for user {caller.sub}"
    if caller.is_agent:
        return f"agent {caller.agent_id}"
    return f"user {caller.sub}"


@mcp.tool(auth=require_scopes("invoices:read"))
def list_invoices() -> list[dict]:
    """List the invoices."""
    return INVOICES


# A caller whose token lacks the scope does not see this tool and cannot call it.
@mcp.tool(auth=require_scopes("invoices:refund"))
def refund(invoice_id: str) -> str:
    """Refund one invoice."""
    return f"Refunded {invoice_id}"


if __name__ == "__main__":
    mcp.run(transport="http", port=int(os.environ.get("PORT", "3000")))
