"""Havendesk Ticketing MCP server (FastMCP + lumoauth-fastmcp).

Verifies every bearer token against LumoAuth, enforces per-tool authorization
through ``auth.tool_policy()``, checks scopes with ``require_scopes()``, and
records the delegated caller (subject + actor) and W3C trace ID on every reply.

`npm run dev` starts it with its settings from .env.
"""

from __future__ import annotations

import os
from dataclasses import replace
from typing import Any

from fastmcp import FastMCP
from lumoauth import AccessTokenClaims
from lumoauth_fastmcp import (
    LumoAuthProvider,
    current_caller,
    current_trace_id,
    require_scopes,
)
from lumoauth_fastmcp.policy import LumoToolPolicy

from data import TicketStore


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
# scripts/dev.mjs and compose.yaml set them from TICKETING_MCP_* in .env.
# LumoAuthProvider fetches the registration of the server at startup, serves RFC 9728
# protected resource metadata, and verifies every token against the organization's keys.
auth = LumoAuthProvider()
mcp = FastMCP("Havendesk Ticketing", auth=auth, middleware=[ToolPolicy(provider=auth)])
store = TicketStore()


def _caller_attribution() -> dict[str, Any]:
    """Capture who called the tool, including RFC 8693 actor delegation and trace ID."""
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


@mcp.tool(auth=require_scopes("tickets:read"))
def list_tickets(status: str | None = None) -> dict[str, Any]:
    """List support tickets in the Havendesk queue, optionally filtered by status."""
    return {
        "tickets": store.list(status=status),
        "caller": _caller_attribution(),
    }


@mcp.tool(auth=require_scopes("tickets:read"))
def get_ticket(ticket_id: str) -> dict[str, Any]:
    """Return a support ticket, its customer thread, and any pending copilot draft."""
    return {
        "ticket": store.get(ticket_id),
        "caller": _caller_attribution(),
    }


@mcp.tool(auth=require_scopes("tickets:write"))
def draft_reply(ticket_id: str, body: str) -> dict[str, Any]:
    """Save a drafted customer reply for review by the support representative."""
    return store.save_draft(ticket_id, body, _caller_attribution())


@mcp.tool(auth=require_scopes("tickets:write"))
def post_reply(ticket_id: str, body: str) -> dict[str, Any]:
    """Send a reply to the customer and record the representative and agent who sent it."""
    return store.post_reply(ticket_id, body, _caller_attribution())


if __name__ == "__main__":
    host = os.environ.get("HOST", "127.0.0.1")
    port = int(os.environ.get("PORT", "8001"))
    mcp.run(transport="http", host=host, port=port)
