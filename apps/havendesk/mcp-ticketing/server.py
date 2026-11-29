"""Havendesk Ticketing MCP server (FastMCP + lumoauth-fastmcp).

Verifies every bearer token against LumoAuth, enforces per-tool authorization
through ``auth.tool_policy()``, checks scopes with ``require_scopes()``, and
records the delegated caller (subject + actor) and W3C trace ID on every reply.

Run locally:
    PORT=8001 python server.py
"""

from __future__ import annotations

import os
from typing import Any

from fastmcp import FastMCP
from lumoauth_fastmcp import (
    LumoAuthProvider,
    current_caller,
    current_trace_id,
    require_scopes,
)

from data import TicketStore

server_id = os.environ.get("TICKETING_MCP_SERVER_ID") or os.environ.get("LUMOAUTH_MCP_SERVER_ID")
client_id = os.environ.get("TICKETING_MCP_CLIENT_ID") or os.environ.get("LUMOAUTH_MCP_CLIENT_ID")
client_secret = os.environ.get("TICKETING_MCP_CLIENT_SECRET") or os.environ.get(
    "LUMOAUTH_MCP_CLIENT_SECRET"
)

# LumoAuthProvider fetches the MCP server registration at startup, serves
# RFC 9728 protected resource metadata, challenges unauthenticated calls,
# and verifies every JWT against the organization's JWKS.
auth = LumoAuthProvider(
    server_id=server_id,
    client_id=client_id,
    client_secret=client_secret,
)

# Enforce LumoAuth's per-tool policy whenever the tool-authorizer credentials are set.
middleware = [auth.tool_policy()] if client_id and client_secret else []

mcp = FastMCP("Havendesk Ticketing", auth=auth, middleware=middleware)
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
