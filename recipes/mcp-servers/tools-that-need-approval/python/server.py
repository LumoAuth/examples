"""An MCP server on FastMCP with one tool that needs the approval of a person.

    python mcp-servers/tools-that-need-approval/python/server.py

It listens on http://localhost:3000/mcp, the resource URI of the registration.
"""

import os

from fastmcp import FastMCP
from lumoauth_fastmcp import LumoAuthProvider, ensure_jit

mcp = FastMCP("Invoices", auth=LumoAuthProvider())


@mcp.tool
def list_invoices() -> list[dict]:
    """List the invoices."""
    return [
        {"id": "INV-1001", "customer": "Northwind Labs", "amount": 1200},
        {"id": "INV-1002", "customer": "Acme", "amount": 300},
    ]


@mcp.tool
def refund(invoice_id: str) -> str:
    """Refund one invoice. Needs an approval for this invoice."""
    # The caller needs a just-in-time permission for this type, this action
    # and this invoice. Without it, the call fails with
    # insufficient_authorization_details, and the error names the detail to
    # ask for. The check is in the body, so the tool stays in the list.
    ensure_jit("payment_initiation", actions=["refund"], identifier=invoice_id)
    return f"Refunded {invoice_id}"


if __name__ == "__main__":
    mcp.run(transport="http", port=int(os.environ.get("PORT", "3000")))
