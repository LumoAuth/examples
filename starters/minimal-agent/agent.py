"""A small agent: Python 3.10 and no packages. Start mcp-server.mjs first.

    python3 agent.py

  1. Register the MCP server and the agent      (Admin API, once)
  2. Get a token for the MCP server             (Admin API)
  3. Call list_invoices: allowed
  4. Call refund_invoice: refused, because nobody approved it
  5. Ask a person for the permission to refund one invoice
  6. After the approval, call refund_invoice with the approved token
"""

import json
import os
import sys
import time
import urllib.error
import urllib.request


def env(name: str, fallback: str = "") -> str:
    value = os.environ.get(name) or fallback
    if not value:
        sys.exit(f"Set {name} first. See .env.example.")
    return value


LUMOAUTH_URL = env("LUMOAUTH_URL", "https://app.lumoauth.dev").rstrip("/")
API = f"{LUMOAUTH_URL}/orgs/{env('LUMOAUTH_ORG_ID')}/api/v1"
API_KEY = env("LUMOAUTH_API_KEY")
MCP_URL = env("MCP_URL", "http://localhost:8081/mcp")
AGENT_OWNER = os.environ.get("AGENT_OWNER")
AGENT_NAME = "Invoice assistant"


def send(method: str, url: str, headers: dict, body=None) -> tuple[int, dict]:
    data = None if body is None else json.dumps(body).encode()
    request = urllib.request.Request(url, data, {"Content-Type": "application/json", **headers}, method=method)
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            return response.status, json.load(response)
    except urllib.error.HTTPError as error:
        raw = error.read().decode()
        try:
            return error.code, json.loads(raw)
        except json.JSONDecodeError:
            return error.code, {"error_description": raw[:200]}


def call(method: str, path: str, headers: dict, body=None) -> dict:
    """One call to the LumoAuth API. Returns the parsed answer."""
    status, answer = send(method, API + path, headers, body)
    if status >= 400:
        raise RuntimeError(f"{method} {path} answered {status}: {json.dumps(answer)}")
    return answer


def admin(method: str, path: str, body=None) -> dict:
    return call(method, path, {"X-API-Key": API_KEY}, body)


def ensure(path: str, matches, create: dict) -> dict:
    """The item of a list that matches, or a new one."""
    page = 1
    while True:
        answer = admin("GET", f"{path}?page={page}&limit=100")
        found = next(filter(matches, answer["data"]), None)
        if found:
            return found
        if not answer.get("pagination", {}).get("hasNextPage"):
            return admin("POST", path, create)["data"]
        page += 1


def call_tool(name: str, args: dict, token: str = "") -> str:
    """One tool call on the MCP server."""
    status, answer = send(
        "POST",
        MCP_URL,
        {"Authorization": f"Bearer {token}"} if token else {},
        {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": args}},
    )
    if "result" in answer:
        return f"{status} {answer['result']['content'][0]['text']}"
    return f"{status} {answer.get('error_description') or answer['error']['message']}"


def main() -> None:
    # 1. The MCP server and the agent. A second run finds both.
    ensure("/admin/mcp/servers", lambda s: s["resource_uri"] == MCP_URL, {
        "name": "Minimal agent server",
        "resource_uri": MCP_URL,
        "endpoint_url": MCP_URL,
        "scopes_supported": ["invoices:read"],
        "require_dpop": False,  # this agent sends plain bearer tokens
    })
    agent_id = ensure("/admin/agents", lambda a: a["name"] == AGENT_NAME and a["status"] == "active", {
        "name": AGENT_NAME,
        "description": "Reads invoices, and asks a person before it refunds one.",
        "capabilities": ["invoices:read"],
    })["agentId"]
    # The owner of an agent cannot approve its requests.
    if AGENT_OWNER:
        admin("PATCH", f"/admin/agents/{agent_id}", {"ownerId": AGENT_OWNER})
    print(f"agent: {agent_id}")

    # 2. Two short-lived tokens. One works at the MCP server only. The other one
    #    works at the LumoAuth API, where the agent asks for permissions.
    def token(**extra) -> str:
        body = {"expiresIn": 600, "scopes": ["invoices:read"], **extra}
        return admin("POST", f"/admin/agents/{agent_id}/token", body)["data"]["accessToken"]

    mcp_token = token(resource=MCP_URL)
    api_token = token()

    def agent(method: str, path: str, body=None) -> dict:
        return call(method, path, {"Authorization": f"Bearer {api_token}"}, body)

    # 3. and 4. What the agent may do by itself.
    print(f"list_invoices without a token: {call_tool('list_invoices', {})}")
    print(f"list_invoices: {call_tool('list_invoices', {}, mcp_token)}")
    print(f"refund_invoice INV-1001: {call_tool('refund_invoice', {'invoice_id': 'INV-1001'}, mcp_token)}")

    # 5. Ask a person. The permission belongs to a task, and ends with it.
    task_id = agent("POST", "/jit/task", {"name": "Refund invoice INV-1001", "type": "finance"})["task_id"]
    try:
        request = agent("POST", "/jit/request", {
            "task_id": task_id,
            "authorization_details": {
                "type": "mcp_action",
                "locations": [MCP_URL],
                "actions": ["invoices:refund"],
                "identifier": "INV-1001",
            },
            "justification": "Northwind Labs asked for a refund of INV-1001.",
            "requested_ttl": 300,
        })
        request_id = request["request_id"]
        print(f"request: {request['status']}. Decide in the portal under AI Agents, Approvals.", flush=True)
        while request["status"] == "pending":
            time.sleep(3)
            request = agent("GET", f"/jit/request/{request_id}/status")
        print(f"request: {request['status']}")
        if request["status"] != "approved":
            return  # denied or expired: no refund

        # 6. The token carries the approved action on the approved invoice.
        approved = agent("POST", f"/jit/request/{request_id}/token", {})["access_token"]
        print(f"refund_invoice INV-1002: {call_tool('refund_invoice', {'invoice_id': 'INV-1002'}, approved)}")
        print(f"refund_invoice INV-1001: {call_tool('refund_invoice', {'invoice_id': 'INV-1001'}, approved)}")
    finally:
        agent("POST", f"/jit/task/{task_id}/complete", {})
        print("task: completed")


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError, urllib.error.URLError) as error:
        sys.exit(str(error))
