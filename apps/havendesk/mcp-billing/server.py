"""Havendesk Billing MCP server (FastMCP + lumoauth-fastmcp).

Protects customer billing tools with LumoAuth JWT verification, per-tool
authorization, and RFC 9396 just-in-time (JIT) permission checks:

- Refunds under $100 require ``billing_refund`` with action ``write`` (medium
  risk), which LumoAuth's auto-approve rule approves immediately without
  waiting for a human while recording the rule in the audit log.
- Refunds of $100 or more require ``billing_refund`` with action ``transfer``
  (high risk), which can never be auto-approved and always requires a support
  representative to approve via the dashboard inbox or phone push prompt.

Run locally:
    PORT=8002 python server.py
"""

from __future__ import annotations

import os
from typing import Any

from fastmcp import FastMCP
from lumoauth_fastmcp import (
    LumoAuthProvider,
    current_caller,
    current_trace_id,
    ensure_jit,
    require_scopes,
)

from data import BillingStore

AUTO_APPROVE_LIMIT_USD = 100.0

server_id = os.environ.get("BILLING_MCP_SERVER_ID") or os.environ.get("LUMOAUTH_MCP_SERVER_ID")
client_id = os.environ.get("BILLING_MCP_CLIENT_ID") or os.environ.get("LUMOAUTH_MCP_CLIENT_ID")
client_secret = os.environ.get("BILLING_MCP_CLIENT_SECRET") or os.environ.get(
    "LUMOAUTH_MCP_CLIENT_SECRET"
)

auth = LumoAuthProvider(
    server_id=server_id,
    client_id=client_id,
    client_secret=client_secret,
)

middleware = [auth.tool_policy()] if client_id and client_secret else []

mcp = FastMCP("Havendesk Billing", auth=auth, middleware=middleware)
store = BillingStore()


def _caller_attribution() -> dict[str, Any]:
    """Capture the verified subject, actor (delegation), and W3C trace ID."""
    caller = current_caller()
    trace_id = current_trace_id()
    if caller is None:
        return {"label": "Local caller", "trace_id": trace_id}
    if caller.is_delegated:
        return {
            "label": f"Haven ({caller.actor}) acting for {caller.sub}",
            "subject": caller.sub,
            "actor": caller.actor,
            "is_delegated": True,
            "scopes": list(caller.scopes),
            "trace_id": trace_id,
        }
    if caller.is_agent:
        return {
            "label": f"Agent {caller.agent_id}",
            "agent_id": caller.agent_id,
            "is_delegated": False,
            "scopes": list(caller.scopes),
            "trace_id": trace_id,
        }
    return {
        "label": f"User {caller.sub}",
        "subject": caller.sub,
        "is_delegated": False,
        "scopes": list(caller.scopes),
        "trace_id": trace_id,
    }


@mcp.tool(auth=require_scopes("billing:read"))
def get_billing_history(customer_email: str) -> dict[str, Any]:
    """Return all invoices and past refunds for a customer email address."""
    return {
        "customer_email": customer_email,
        "invoices": store.history_for(customer_email),
        "caller": _caller_attribution(),
    }


@mcp.tool(auth=require_scopes("billing:refund"))
def issue_refund(invoice_id: str, amount_usd: float, reason: str) -> dict[str, Any]:
    """Issue a refund for an invoice after verifying the required JIT permission.

    Amounts below $100 require ``billing_refund`` / ``write`` (covered by the
    auto-approve rule in LumoAuth). Amounts of $100 or more require
    ``billing_refund`` / ``transfer`` (always requires human approval).
    """
    # Validate the invoice before checking JIT so an unknown invoice fails cleanly.
    store.get_invoice(invoice_id)

    if amount_usd < AUTO_APPROVE_LIMIT_USD:
        ensure_jit("billing_refund", actions=["write"], identifier=invoice_id)
        approval_mode = "auto_approve_rule"
    else:
        ensure_jit("billing_refund", actions=["transfer"], identifier=invoice_id)
        approval_mode = "human_jit_approval"

    return store.record_refund(
        invoice_id=invoice_id,
        amount_usd=amount_usd,
        reason=reason,
        approval_mode=approval_mode,
        attribution=_caller_attribution(),
    )


if __name__ == "__main__":
    host = os.environ.get("HOST", "127.0.0.1")
    port = int(os.environ.get("PORT", "8002"))
    mcp.run(transport="http", host=host, port=port)
