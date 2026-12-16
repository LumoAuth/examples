"""Havendesk Billing MCP server (FastMCP + lumoauth-fastmcp).

It checks four things before it returns money:

1. The access token: issued by the organization, for this server, with the scope.
2. Haven's signature on the request (signature.py).
3. The tool grant: LumoAuth says whether Haven may call this tool.
4. The approval: a just-in-time token for this invoice and this amount.

`npm run dev` starts it with its settings from .env.
"""

from __future__ import annotations

import os
from dataclasses import replace
from pathlib import Path
from typing import Any

from fastmcp import FastMCP
from fastmcp.server.dependencies import get_http_headers
from lumoauth import AccessTokenClaims
from lumoauth_fastmcp import (
    LumoAuthProvider,
    current_caller,
    current_trace_id,
    ensure_jit,
    require_scopes,
)
from lumoauth_fastmcp.policy import LumoToolPolicy
from starlette.middleware import Middleware

from data import BillingStore
from signature import RequireHavenSignature, SignatureVerifier, load_public_key

APPROVAL_LIMIT_USD = 100.0


class ToolPolicy(LumoToolPolicy):
    """Ask LumoAuth about the agent that makes the call.

    A delegated token names the person as its subject and Haven as its actor. The
    tool grants that `npm run seed` writes belong to Haven, so ask about Haven. The
    person's side of the delegation is the scope list of the token.
    """

    async def is_allowed(self, caller: AccessTokenClaims, tool: str) -> bool:
        if caller.is_delegated and caller.actor:
            caller = replace(caller, sub=caller.actor, is_agent=True)
        return await super().is_allowed(caller, tool)


# The LUMOAUTH_MCP_* variables name this server and its own OAuth client.
# scripts/dev.mjs and compose.yaml set them from BILLING_MCP_* in .env.
auth = LumoAuthProvider()
mcp = FastMCP("Havendesk Billing", auth=auth, middleware=[ToolPolicy(provider=auth)])
haven_key = load_public_key(
    Path(os.environ.get("HAVEN_AAUTH_PUBLIC_KEY_FILE") or Path(__file__).parent.parent / "keys/haven-aauth.pub.json")
)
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
def issue_refund(invoice_id: str, amount_usd: float, reason: str, requested_by: str) -> dict[str, Any]:
    """Issue a refund after LumoAuth approved this invoice and this amount.

    The action is `write` while the refunds of the invoice stay under $100 in total.
    An auto-approve rule can cover it. From $100 on it is `transfer`, which LumoAuth
    grades as high risk, so a person must decide.
    """
    # Find a wrong invoice or amount before anyone is asked to approve it.
    already_refunded = store.check_refund(invoice_id, amount_usd)
    small = already_refunded + amount_usd < APPROVAL_LIMIT_USD

    # The identifier holds the amount, so an approval for $400 cannot pay out $500.
    ensure_jit(
        "billing_refund",
        actions=["write" if small else "transfer"],
        identifier=f"{invoice_id}/usd-{amount_usd:.2f}",
    )
    store.use_approval(get_http_headers().get("x-lumoauth-jit-token", ""))

    return store.record_refund(
        invoice_id=invoice_id,
        amount_usd=amount_usd,
        reason=reason,
        requested_by=requested_by,
        approval_mode="auto_approve_rule" if small else "human_jit_approval",
        attribution=_caller_attribution(),
    )


if __name__ == "__main__":
    host = os.environ.get("HOST", "127.0.0.1")
    port = int(os.environ.get("PORT", "8002"))
    mcp.run(
        transport="http",
        host=host,
        port=port,
        middleware=[Middleware(RequireHavenSignature, verifier=SignatureVerifier(haven_key))],
    )
