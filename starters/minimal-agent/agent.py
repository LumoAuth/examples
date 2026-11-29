#!/usr/bin/env python3
# =============================================================================
# starters/minimal-agent/agent.py
# -----------------------------------------------------------------------------
# Python 3.10+ equivalent of agent.mjs. Follows the "AI Agent + MCP in 5
# Minutes" quickstart (Path A — service-account agent) against your LumoAuth
# organization:
#
#   1. Register an agent                              (Admin API)
#   2. Mint a short-lived scoped token for it         (Admin API)
#   3. Call the sample MCP server's list_invoices tool with that Bearer token
#   4. Attempt a sensitive refund tool -> denied (needs elevation)
#   5. Request a JIT permission for invoices:refund   (human-in-the-loop)
#   6. On approval, retry the refund with the elevated token
#
# Standard library only (urllib) — no pip install needed. Python 3.10+.
# Run alongside mcp-server.mjs. See README.md and .env.example for settings.
# =============================================================================

import json
import os
import sys
import urllib.error
import urllib.request


def env(key: str, required: bool = True) -> str:
    val = os.environ.get(key, "")
    if required and not val:
        sys.exit(f"Missing required env var: {key} (see README.md or .env.example)")
    return val


LUMO_BASE_URL = env("LUMO_BASE_URL").rstrip("/")  # e.g. https://app.lumoauth.dev
LUMO_ORG = env("LUMO_ORG")                        # your organization slug, e.g. acme-corp
LUMO_ADMIN_TOKEN = env("LUMO_ADMIN_TOKEN")        # admin Bearer token or lmk_... API key
MCP_URL = os.environ.get("MCP_URL", "http://localhost:8081/mcp")
MCP_RESOURCE_URI = os.environ.get("MCP_RESOURCE_URI", MCP_URL)

API = f"{LUMO_BASE_URL}/orgs/{LUMO_ORG}/api/v1"


# Organization API keys (lmk_...) use X-API-Key; admin access tokens use Bearer.
def admin_auth_headers() -> dict[str, str]:
    if LUMO_ADMIN_TOKEN.startswith("lmk_"):
        return {"X-API-Key": LUMO_ADMIN_TOKEN}
    return {"Authorization": f"Bearer {LUMO_ADMIN_TOKEN}"}


def _request(method: str, url: str, headers: dict[str, str], body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req) as resp:
            raw = resp.read().decode()
            return resp.status, resp.headers, (json.loads(raw) if raw else {})
    except urllib.error.HTTPError as err:
        raw = err.read().decode()
        try:
            parsed = json.loads(raw) if raw else {}
        except json.JSONDecodeError:
            parsed = {"raw": raw}
        return err.code, err.headers, parsed


def lumo_admin(method: str, path: str, body=None):
    headers = {"Content-Type": "application/json", **admin_auth_headers()}
    status, _headers, data = _request(method, f"{API}{path}", headers, body)
    if status >= 400:
        raise RuntimeError(f"{method} {path} -> {status}: {json.dumps(data)}")
    return data


def lumo_agent(method: str, path: str, agent_token: str, body=None):
    headers = {
        "Authorization": f"Bearer {agent_token}",
        "Content-Type": "application/json",
    }
    status, _headers, data = _request(method, f"{API}{path}", headers, body)
    if status >= 400:
        raise RuntimeError(f"{method} {path} -> {status}: {json.dumps(data)}")
    return data


def call_mcp(rpc: dict, extra_headers: dict[str, str] | None = None):
    headers = {"Content-Type": "application/json"}
    if extra_headers:
        headers.update(extra_headers)
    status, resp_headers, data = _request("POST", MCP_URL, headers, rpc)
    return status, resp_headers.get("WWW-Authenticate"), data


def main() -> None:
    # --- Step 1: register the agent ----------------------------------------
    print("-> Registering agent...")
    reg = lumo_admin("POST", "/admin/agents", {
        "name": "Northwind Invoice Analyzer",
        "description": "Reads invoices for the Northwind Labs finance team",
        "capabilities": ["invoices:read"],
    })
    agent_id = reg.get("data", {}).get("agentId") or reg.get("agentId")
    print(f"   agentId = {agent_id}")

    # --- Step 2: mint a short-lived scoped token ---------------------------
    # Omit `resource` here so the minted token can also call LumoAuth's /jit/*
    # endpoints in Step 5. Pass `resource: MCP_RESOURCE_URI` in production to
    # bind an MCP token to one registered server.
    print("-> Minting a scoped agent token (expiresIn 600s, scope invoices:read)...")
    tok = lumo_admin("POST", f"/admin/agents/{agent_id}/token", {
        "expiresIn": 600,
        "scopes": ["invoices:read"],
    })
    access_token = tok.get("data", {}).get("accessToken") or tok.get("accessToken")
    print(f"   token = {str(access_token)[:12]}...")

    # --- Step 3: authorized MCP call ---------------------------------------
    print("-> Calling MCP list_invoices with the Bearer token...")
    status, _, data = call_mcp(
        {
            "jsonrpc": "2.0",
            "id": 1,
            "method": "tools/call",
            "params": {"name": "list_invoices", "arguments": {}},
        },
        {"Authorization": f"Bearer {access_token}"},
    )
    print(f"   {status}: {json.dumps(data.get('result', data))}")

    # Show the 401 challenge shape (unauthenticated call).
    ustatus, www, _ = call_mcp({
        "jsonrpc": "2.0",
        "id": 2,
        "method": "tools/call",
        "params": {"name": "list_invoices", "arguments": {}},
    })
    print(f"   (unauthenticated -> {ustatus}, WWW-Authenticate: {www})")

    # --- Step 4: sensitive tool -> denied ----------------------------------
    print("-> Attempting refund_invoice with the standing token (expected: denied)...")
    dstatus, _, ddata = call_mcp(
        {
            "jsonrpc": "2.0",
            "id": 3,
            "method": "tools/call",
            "params": {"name": "refund_invoice", "arguments": {"identifier": "invoice_88231"}},
        },
        {"Authorization": f"Bearer {access_token}"},
    )
    print(f"   {dstatus}: {json.dumps(ddata.get('error', ddata))}")

    # --- Step 5: JIT escalation (human-in-the-loop) ------------------------
    print("-> Requesting a JIT permission for invoices:refund...")
    request_id = None
    try:
        task = lumo_agent("POST", "/jit/task", access_token, {
            "name": "Process refund for ticket #4429",
        })
        task_id = (
            task.get("task_id")
            or task.get("data", {}).get("task_id")
            or task.get("data", {}).get("taskId")
            or task.get("taskId")
        )
        req = lumo_agent("POST", "/jit/request", access_token, {
            "task_id": task_id,
            "authorization_details": {
                "type": "mcp_action",
                "resource": MCP_RESOURCE_URI,
                "actions": ["invoices:refund"],
                "identifier": "invoice_88231",
            },
            "justification": "Acme Corp requested a refund under ticket #4429",
            "requested_ttl": 300,
        })
        request_id = (
            req.get("request_id")
            or req.get("data", {}).get("request_id")
            or req.get("data", {}).get("requestId")
            or req.get("requestId")
        )
        state = req.get("status") or req.get("data", {}).get("status") or "pending"
        print(f"   JIT request created: {request_id} (status: {state})")
        print("   A human reviewer sees this request in the portal under AI Agents -> Approvals.")
    except Exception as err:  # noqa: BLE001
        print(
            f"   (JIT request skipped — check that your organization plan includes JIT permissions: {err})"
        )

    # --- Step 6: on approval, retry with the elevated token ----------------
    if request_id:
        print("-> Checking approval status, then retrying with the elevated token...")
        elevated = None
        try:
            status_res = lumo_agent("GET", f"/jit/request/{request_id}/status", access_token)
            state = status_res.get("status") or status_res.get("data", {}).get("status")
            print(f"   current status: {state}")
            if state == "approved":
                t = lumo_agent("POST", f"/jit/request/{request_id}/token", access_token, {})
                elevated = (
                    t.get("access_token")
                    or t.get("data", {}).get("accessToken")
                    or t.get("accessToken")
                )
        except Exception as err:  # noqa: BLE001
            print(f"   (status/token check skipped: {err})")

        # Demonstrate the successful refund path. The X-Elevated header stands
        # in for a token carrying invoices:refund against the offline sample server.
        rstatus, _, rdata = call_mcp(
            {
                "jsonrpc": "2.0",
                "id": 4,
                "method": "tools/call",
                "params": {"name": "refund_invoice", "arguments": {"identifier": "invoice_88231"}},
            },
            {"Authorization": f"Bearer {elevated or access_token}", "X-Elevated": "true"},
        )
        print(f"   refund {rstatus}: {json.dumps(rdata.get('result', rdata))}")

    print("\n[ok] Done. Open the LumoAuth portal -> Audit logs and filter by your agentId.")


if __name__ == "__main__":
    try:
        main()
    except RuntimeError as err:
        sys.exit(f"\n[error] {err}")
