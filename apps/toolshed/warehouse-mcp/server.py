"""Toolshed Warehouse MCP server (FastMCP + lumoauth-fastmcp).

Exposes Northwind Labs' internal analytics warehouse over MCP with:
- RFC 9728 Protected Resource Metadata and 401 Bearer challenges
- DPoP left off (require_dpop=False) so Claude Code and Cursor can connect
- Zanzibar per-tool filtering and enforcement via auth.tool_policy()
- Just-in-time human approval (RFC 9396) on drop_staging_table via ensure_jit()

Run locally:
    python server.py
"""

from __future__ import annotations

import logging
import os
import re
import sys
from typing import Any

from fastmcp import FastMCP
from lumoauth_fastmcp import (
    LumoAuthProvider,
    current_caller,
    current_trace_id,
    ensure_jit,
    require_scopes,
)
from starlette.requests import Request
from starlette.responses import JSONResponse

logging.basicConfig(
    level=os.environ.get("LOG_LEVEL", "INFO").upper(),
    format="%(asctime)s [warehouse-mcp] %(levelname)s %(message)s",
)
logger = logging.getLogger("toolshed.warehouse")

LUMOAUTH_URL = (os.environ.get("LUMOAUTH_URL") or "https://app.lumoauth.dev").rstrip("/")
ORG_ID = os.environ.get("LUMOAUTH_ORG_ID") or ""
SERVER_ID = os.environ.get("WAREHOUSE_MCP_SERVER_ID") or os.environ.get("LUMOAUTH_MCP_SERVER_ID") or ""
MCP_CLIENT_ID = os.environ.get("LUMOAUTH_MCP_CLIENT_ID") or ""
MCP_CLIENT_SECRET = os.environ.get("LUMOAUTH_MCP_CLIENT_SECRET") or ""
PORT = int(os.environ.get("PORT", "3001"))
HOST = os.environ.get("HOST", "0.0.0.0")
MCP_PATH = os.environ.get("MCP_PATH", "/warehouse/mcp")


def _portal_link(subpath: str) -> str:
    slug = ORG_ID or "<org>"
    return f"{LUMOAUTH_URL}/orgs/{slug}/portal/{subpath.lstrip('/')}"


def _require_config() -> None:
    """Fail fast with actionable portal links when required settings are missing."""
    missing: list[tuple[str, str]] = []
    if not ORG_ID:
        missing.append(("LUMOAUTH_ORG_ID", _portal_link("")))
    if not SERVER_ID:
        missing.append(("WAREHOUSE_MCP_SERVER_ID", _portal_link("mcp-servers")))
    if not MCP_CLIENT_ID:
        missing.append(("LUMOAUTH_MCP_CLIENT_ID", _portal_link("applications")))
    if not MCP_CLIENT_SECRET:
        missing.append(("LUMOAUTH_MCP_CLIENT_SECRET", _portal_link("applications")))
    if missing:
        lines = [
            "Warehouse MCP server is missing required LumoAuth settings.",
            "Run `npm run seed` from the Toolshed root directory, or create them in the portal:",
        ]
        for env_var, link in missing:
            lines.append(f"  - {env_var}: {link}")
        print("\n".join(lines), file=sys.stderr)
        sys.exit(1)


_require_config()

# LumoAuthProvider reads the MCP server registration from LumoAuth at start-up.
# require_dpop=False keeps plain Bearer tokens enabled so coding agents such as
# Claude Code and Cursor can connect over OAuth 2.1 + PKCE / CIMD.
auth = LumoAuthProvider(
    org_id=ORG_ID,
    server_id=SERVER_ID,
    lumoauth_url=LUMOAUTH_URL,
    client_id=MCP_CLIENT_ID,
    client_secret=MCP_CLIENT_SECRET,
    require_dpop=False,
)

# auth.tool_policy() asks LumoAuth about every tool in tools/list and tools/call
# using the server's own client credentials (mcp:authorize). Callers never see
# tools that their Zanzibar grants do not allow.
mcp = FastMCP(
    "Toolshed Warehouse",
    auth=auth,
    middleware=[auth.tool_policy()],
)

# Fictional Northwind Labs warehouse schema and sample analytics rows.
TABLES: dict[str, dict[str, Any]] = {
    "orders": {
        "schema": "analytics",
        "kind": "production",
        "columns": [
            {"name": "order_id", "type": "varchar"},
            {"name": "customer", "type": "varchar"},
            {"name": "amount_usd", "type": "numeric"},
            {"name": "region", "type": "varchar"},
            {"name": "status", "type": "varchar"},
        ],
        "rows": [
            {"order_id": "ORD-4011", "customer": "Acme", "amount_usd": 14800, "region": "us-west", "status": "settled"},
            {"order_id": "ORD-4012", "customer": "Globex", "amount_usd": 9250, "region": "eu-central", "status": "settled"},
            {"order_id": "ORD-4013", "customer": "Contoso", "amount_usd": 21400, "region": "us-east", "status": "pending"},
        ],
    },
    "release_metrics": {
        "schema": "analytics",
        "kind": "production",
        "columns": [
            {"name": "release_tag", "type": "varchar"},
            {"name": "error_rate_pct", "type": "numeric"},
            {"name": "p95_latency_ms", "type": "integer"},
        ],
        "rows": [
            {"release_tag": "v2.14.2", "error_rate_pct": 0.12, "p95_latency_ms": 148},
            {"release_tag": "v2.14.3", "error_rate_pct": 0.08, "p95_latency_ms": 132},
        ],
    },
    "staging_events": {
        "schema": "staging",
        "kind": "staging",
        "columns": [
            {"name": "event_id", "type": "varchar"},
            {"name": "source", "type": "varchar"},
            {"name": "ingested_at", "type": "timestamp"},
        ],
        "rows": [
            {"event_id": "EVT-901", "source": "checkout-replay", "ingested_at": "2026-11-29T08:15:00Z"},
            {"event_id": "EVT-902", "source": "billing-backfill", "ingested_at": "2026-11-29T08:22:00Z"},
        ],
    },
    "staging_backfill_nov": {
        "schema": "staging",
        "kind": "staging",
        "columns": [
            {"name": "batch_id", "type": "varchar"},
            {"name": "row_count", "type": "integer"},
        ],
        "rows": [
            {"batch_id": "BATCH-11", "row_count": 48200},
        ],
    },
}


def _log_tool_step(tool_name: str, note: str, docs_path: str) -> None:
    caller = current_caller()
    subject = caller.sub if caller else "anonymous"
    trace_id = current_trace_id() or (getattr(caller, "trace_id", None) if caller else None) or "none"
    scopes = " ".join(caller.scopes) if caller else ""
    logger.info(
        "[How this works] tool=%s caller=%s scopes=[%s] trace_id=%s | %s | docs=https://docs.lumoauth.dev/%s",
        tool_name,
        subject,
        scopes,
        trace_id,
        note,
        docs_path,
    )


@mcp.custom_route("/healthz", methods=["GET"])
async def healthz(_request: Request) -> JSONResponse:
    return JSONResponse(
        {
            "status": "ok",
            "service": "warehouse-mcp",
            "serverId": SERVER_ID,
            "requireDpop": auth.require_dpop,
            "resource": auth.resource,
        }
    )


@mcp.custom_route("/warehouse/healthz", methods=["GET"])
async def warehouse_healthz(request: Request) -> JSONResponse:
    return await healthz(request)


@mcp.tool
def whoami() -> dict[str, Any]:
    """Return the verified caller identity, scopes, and trace correlation ID."""
    caller = current_caller()
    if caller is None:
        return {"authenticated": False}
    _log_tool_step("whoami", "Returned verified caller claims from LumoAuth at+jwt.", "mcp/server-implementation")
    return {
        "subject": caller.sub,
        "kind": "delegated" if caller.is_delegated else ("agent" if caller.is_agent else "user"),
        "agent_id": caller.agent_id,
        "actor": caller.actor,
        "scopes": list(caller.scopes),
        "dpop_bound": bool(caller.cnf and caller.cnf.get("jkt")),
        "trace_id": current_trace_id(),
    }


@mcp.tool(auth=require_scopes("warehouse:read"))
def list_tables() -> list[dict[str, Any]]:
    """List tables available in the Northwind Labs analytics and staging schemas."""
    _log_tool_step("list_tables", "Allowed by warehouse:read scope and Zanzibar tool policy.", "mcp/server-implementation")
    return [
        {
            "name": name,
            "schema": meta["schema"],
            "kind": meta["kind"],
            "row_count": len(meta["rows"]),
        }
        for name, meta in TABLES.items()
    ]


@mcp.tool(auth=require_scopes("warehouse:read"))
def describe_table(table: str) -> dict[str, Any]:
    """Inspect the columns and schema of a single warehouse table."""
    meta = TABLES.get(table)
    if meta is None:
        raise ValueError(f"Unknown table '{table}'. Available tables: {', '.join(sorted(TABLES))}")
    _log_tool_step("describe_table", f"Inspected table '{table}'.", "mcp/server-implementation")
    return {
        "table": table,
        "schema": meta["schema"],
        "kind": meta["kind"],
        "columns": meta["columns"],
    }


@mcp.tool(auth=require_scopes("warehouse:query"))
def run_query(sql: str) -> dict[str, Any]:
    """Run a read-only SELECT query against Northwind Labs sample warehouse tables."""
    normalized = sql.strip()
    if not re.match(r"^select\b", normalized, re.IGNORECASE):
        raise ValueError("Only read-only SELECT queries are permitted in run_query.")
    match = re.search(r"\bfrom\s+([a-zA-Z0-9_]+)", normalized, re.IGNORECASE)
    if not match:
        raise ValueError("Specify a table in a FROM clause, for example: SELECT * FROM orders")
    table = match.group(1)
    meta = TABLES.get(table)
    if meta is None:
        raise ValueError(f"Unknown table '{table}'. Available tables: {', '.join(sorted(TABLES))}")
    _log_tool_step("run_query", f"Executed read-only query on '{table}'.", "agents/fine-grained-authz")
    return {
        "table": table,
        "row_count": len(meta["rows"]),
        "rows": meta["rows"],
    }


@mcp.tool(auth=require_scopes("warehouse:admin"))
def drop_staging_table(table_name: str) -> dict[str, Any]:
    """Drop a staging table. Requires a just-in-time human approval for that exact table."""
    meta = TABLES.get(table_name)
    if meta is None:
        raise ValueError(f"Unknown table '{table_name}'.")
    if meta["kind"] != "staging":
        raise ValueError(f"Table '{table_name}' is a production table and cannot be dropped.")

    # The check runs in the tool body so callers with the Zanzibar grant can
    # discover the tool, trigger insufficient_authorization_details, and ask
    # a human approver for that exact table_name.
    ensure_jit("warehouse_maintenance", actions=["drop_table"], identifier=table_name)

    del TABLES[table_name]
    _log_tool_step(
        "drop_staging_table",
        f"Verified RFC 9396 JIT grant for table '{table_name}' and dropped staging table.",
        "agents/jit",
    )
    return {
        "dropped": table_name,
        "remaining_tables": sorted(TABLES),
    }


if __name__ == "__main__":
    logger.info(
        "Starting Toolshed Warehouse MCP on http://%s:%d%s (server_id=%s, require_dpop=%s)",
        HOST,
        PORT,
        MCP_PATH,
        SERVER_ID,
        auth.require_dpop,
    )
    mcp.run(transport="http", host=HOST, port=PORT, path=MCP_PATH)
