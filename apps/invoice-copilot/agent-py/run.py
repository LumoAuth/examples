#!/usr/bin/env python3
"""Invoice Copilot agent (Python twin) — runs all six LumoAuth flows against
the local Invoices MCP server and prints a structured "How this works" trace:

  1. First call     — unauthenticated POST -> 401 + RFC 9728 metadata discovery
  2. Token          — client-credentials auth + RFC 8707 MCP token exchange
  3. Read           — list_invoices and get_invoice with the scoped Bearer token
  4. Refund refused — Ask API preflight denial + MCP server RFC 9396 JIT hint
  5. Approval       — JIT task + permission request + polling until approved
  6. Refund         — approved refund_invoice, single-invoice isolation check,
                      task completion, refusal of the revoked token, and audit
                      log lookup

Run:
    python3 agent-py/run.py
    python3 agent-py/run.py --check
"""

from __future__ import annotations

import asyncio
import base64
import datetime as dt
import json
import os
import pathlib
import re
import sys
import time
from typing import Any
from urllib.parse import urljoin, urlparse

import requests
from fastmcp import Client
from fastmcp.client.transports import StreamableHttpTransport
from fastmcp.exceptions import ToolError
from lumoauth import JITContext, LumoAuthAgent

APP_ROOT = pathlib.Path(__file__).resolve().parent.parent
AGENT_NAME = "Invoice Copilot"
PLACEHOLDERS = {
    "",
    "REPLACE_ME",
    "your-org-slug",
    "lmk_REPLACE_ME",
    "mcp_REPLACE_ME",
    "agt_REPLACE_ME",
}


def load_dotenv(env_path: pathlib.Path = APP_ROOT / ".env") -> bool:
    """Load KEY=VALUE lines from ../.env without overriding process env vars."""
    if not env_path.exists():
        return False
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("export "):
            line = line[7:].strip()
        if "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
            value = value[1:-1]
        if not os.environ.get(key):
            os.environ[key] = value
    return True


def is_configured(value: str | None) -> bool:
    return bool(value and value.strip() not in PLACEHOLDERS)


def portal_url(segment: str = "") -> str:
    base_url = os.environ.get("LUMOAUTH_URL", "https://app.lumoauth.dev").rstrip("/")
    org = os.environ.get("LUMOAUTH_ORG_ID", "").strip()
    org_slug = org if is_configured(org) else "<org>"
    suffix = f"/{segment.lstrip('/')}" if segment else ""
    return f"{base_url}/orgs/{org_slug}/portal{suffix}"


def check_agent_config() -> list[dict[str, str]]:
    """Return missing required settings with direct portal links."""
    missing: list[dict[str, str]] = []
    if not is_configured(os.environ.get("LUMOAUTH_ORG_ID")):
        missing.append(
            {
                "name": "LUMOAUTH_ORG_ID",
                "help": f"Find your organization slug at {portal_url('onboarding')}",
            }
        )
    if not is_configured(os.environ.get("AGENT_CLIENT_ID")):
        missing.append(
            {
                "name": "AGENT_CLIENT_ID",
                "help": f"Run `npm run seed` or register an agent at {portal_url('agents')}",
            }
        )
    if not is_configured(os.environ.get("AGENT_CLIENT_SECRET")):
        missing.append(
            {
                "name": "AGENT_CLIENT_SECRET",
                "help": f"Run `npm run seed` or rotate the agent secret at {portal_url('agents')}",
            }
        )
    return missing


def decode_jwt_part(part: str) -> dict[str, Any]:
    padded = part + "=" * (-len(part) % 4)
    return json.loads(base64.urlsafe_b64decode(padded).decode("utf-8"))


def inspect_jwt(token: str) -> dict[str, Any] | None:
    """Decode JWT header and payload safely without printing raw token bytes."""
    parts = token.split(".")
    if len(parts) != 3:
        return None
    try:
        header = decode_jwt_part(parts[0])
        payload = decode_jwt_part(parts[1])
    except Exception:
        return None

    now = int(time.time())
    exp = payload.get("exp")
    expires_in = max(0, int(exp) - now) if isinstance(exp, (int, float)) else None

    claims: dict[str, Any] = {
        k: payload[k]
        for k in ("iss", "sub", "aud", "client_id", "scope", "is_agent", "jit")
        if k in payload
    }
    if expires_in is not None:
        claims["expires_in_seconds"] = expires_in
    if isinstance(payload.get("permissions"), dict):
        perms = payload["permissions"]
        claims["permissions"] = {
            k: perms[k]
            for k in ("agent_id", "task_id", "jit_request_id", "authorization_details")
            if k in perms
        }
    elif isinstance(payload.get("authorization_details"), list):
        claims["authorization_details"] = payload["authorization_details"]

    return {
        "redacted": f"{token[:10]}…[redacted]",
        "header": {k: header.get(k) for k in ("alg", "typ", "kid")},
        "claims": claims,
    }


BADGES = {"pending": "[ ]", "active": "[~]", "done": "[ok]", "failed": "[x]"}


class FlowTracer:
    """Structured terminal tracer modeled on LumoAuth's HowThisWorks FlowStep."""

    def __init__(self, title: str, as_json: bool = False) -> None:
        self.title = title
        self.as_json = as_json
        self.steps: list[dict[str, Any]] = []
        if not self.as_json:
            print(f"\n=== {self.title} ===\n")

    def record(
        self,
        *,
        step_id: str,
        title: str,
        state: str = "done",
        request: dict[str, str] | None = None,
        status: int | None = None,
        note: str | None = None,
        error: str | None = None,
        token: str | None = None,
        data: dict[str, Any] | None = None,
        docs_href: str | None = None,
    ) -> dict[str, Any]:
        entry: dict[str, Any] = {
            "number": len(self.steps) + 1,
            "id": step_id,
            "title": title,
            "state": state,
        }
        if request:
            entry["request"] = request
        if status is not None:
            entry["status"] = status
        if note:
            entry["note"] = note
        if error:
            entry["error"] = error
        if token:
            entry["token"] = inspect_jwt(token)
        if data is not None:
            entry["data"] = data
        if docs_href:
            entry["docsHref"] = docs_href
        self.steps.append(entry)

        if not self.as_json:
            self._print_step(entry)
        return entry

    def _print_step(self, entry: dict[str, Any]) -> None:
        icon = BADGES.get(entry["state"], "[ ]")
        print(f"{icon} {entry['number']}. {entry['title']}")
        if "request" in entry:
            req = entry["request"]
            suffix = f" -> HTTP {entry['status']}" if "status" in entry else ""
            print(f"    Request: {req['method']} {req['url']}{suffix}")
        if "note" in entry:
            print(f"    What happened: {entry['note']}")
        if "error" in entry:
            print(f"    Refusal: {entry['error']}")
        if entry.get("token"):
            tok = entry["token"]
            print(f"    Token ({tok['redacted']}):")
            print(f"      header: {json.dumps(tok['header'])}")
            print(f"      claims: {json.dumps(tok['claims'])}")
        if "data" in entry:
            print(f"    Details: {json.dumps(entry['data'])}")
        if "docsHref" in entry:
            print(f"    Docs:    {entry['docsHref']}")
        print()

    def finish(self) -> None:
        if self.as_json:
            print(json.dumps({"title": self.title, "steps": self.steps}, indent=2))


def fetch_protected_resource_metadata(metadata_url: str, fallback_mcp_url: str) -> tuple[str, int, dict[str, Any]]:
    try:
        resp = requests.get(metadata_url, headers={"Accept": "application/json"}, timeout=10)
        if resp.ok:
            return metadata_url, resp.status_code, resp.json()
    except requests.RequestException:
        pass

    parsed = urlparse(metadata_url)
    path_and_query = parsed.path + (f"?{parsed.query}" if parsed.query else "")
    rewritten = urljoin(fallback_mcp_url, path_and_query)
    resp = requests.get(rewritten, headers={"Accept": "application/json"}, timeout=10)
    resp.raise_for_status()
    return rewritten, resp.status_code, resp.json()


def parse_authorization_details_hint(message: str) -> dict[str, Any] | None:
    match = re.search(r"authorization_details_hint=(\[.*\]|\{.*\})", message)
    if not match:
        return None
    try:
        parsed = json.loads(match.group(1))
        return parsed[0] if isinstance(parsed, list) else parsed
    except json.JSONDecodeError:
        return None


def tool_text(result: Any) -> str:
    content = getattr(result, "content", None) or []
    if not content:
        return ""
    return getattr(content[0], "text", "") or ""


async def call_refund(
    mcp_url: str,
    mcp_token: str,
    invoice_id: str,
    reason: str | None = None,
    jit_token: str | None = None,
) -> tuple[str | None, str | None, dict[str, Any] | None]:
    headers = {"X-LumoAuth-Jit-Token": jit_token} if jit_token else {}
    args: dict[str, Any] = {"invoice_id": invoice_id}
    if reason:
        args["reason"] = reason
    async with Client(StreamableHttpTransport(mcp_url, auth=mcp_token, headers=headers)) as client:
        try:
            result = await client.call_tool("refund_invoice", args)
            return tool_text(result), None, None
        except ToolError as exc:
            err_text = str(exc)
            return None, err_text, parse_authorization_details_hint(err_text)


def run_check_mode(mcp_url: str, invoice_id: str) -> None:
    lumo_url = os.environ.get("LUMOAUTH_URL", "https://app.lumoauth.dev").rstrip("/")
    org_id = os.environ.get("LUMOAUTH_ORG_ID", "").strip()
    missing = check_agent_config()

    print("Invoice Copilot (Python agent) — configuration check\n")
    print(f"  LUMOAUTH_URL:        {lumo_url}")
    print(f"  LUMOAUTH_ORG_ID:     {org_id or '(missing)'}")
    print(
        f"  AGENT_CLIENT_ID:     "
        f"{os.environ.get('AGENT_CLIENT_ID') if is_configured(os.environ.get('AGENT_CLIENT_ID')) else '(missing)'}"
    )
    print(
        f"  AGENT_CLIENT_SECRET: "
        f"{'(set)' if is_configured(os.environ.get('AGENT_CLIENT_SECRET')) else '(missing)'}"
    )
    print(f"  MCP_URL:             {mcp_url}")
    print(f"  INVOICE_ID:          {invoice_id}")

    if missing:
        print("\nMissing required settings:", file=sys.stderr)
        for item in missing:
            print(f"  - {item['name']}: {item['help']}", file=sys.stderr)
        sys.exit(1)

    print("\nAll required settings are present. Run `python3 agent-py/run.py` with the MCP server running.")


async def run() -> None:
    load_dotenv()

    check_only = "--check" in sys.argv
    json_mode = "--json" in sys.argv

    lumo_url = os.environ.get("LUMOAUTH_URL", "https://app.lumoauth.dev").rstrip("/")
    org_id = os.environ.get("LUMOAUTH_ORG_ID", "").strip()
    mcp_url = os.environ.get("MCP_URL", "http://localhost:3101/mcp").rstrip("/")
    target_invoice_id = os.environ.get("INVOICE_ID", "INV-88231").strip()
    other_invoice_id = "INV-88231" if target_invoice_id == "INV-88232" else "INV-88232"

    if check_only:
        run_check_mode(mcp_url, target_invoice_id)
        return

    missing = check_agent_config()
    if missing:
        print("Invoice Copilot cannot start because required settings are missing:\n", file=sys.stderr)
        for item in missing:
            print(f"  - Missing {item['name']}", file=sys.stderr)
            print(f"    {item['help']}", file=sys.stderr)
        print("\nCopy .env.example to .env, run `npm run seed`, and start the agent again.", file=sys.stderr)
        sys.exit(1)

    run_started_at = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    tracer = FlowTracer(title="How this works — Invoice Copilot (Python)", as_json=json_mode)

    # ── Flow 1: First call (401 challenge + RFC 9728 discovery) ─────────
    unauth = requests.post(
        mcp_url,
        json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"},
        headers={"Accept": "application/json, text/event-stream"},
        timeout=10,
    )
    www_authenticate = unauth.headers.get("WWW-Authenticate", "")
    meta_match = re.search(r'resource_metadata="([^"]+)"', www_authenticate)
    if unauth.status_code != 401 or not meta_match:
        tracer.record(
            step_id="first-call",
            title="The agent calls the MCP server without a token",
            state="failed",
            request={"method": "POST", "url": mcp_url},
            status=unauth.status_code,
            error=f"Expected HTTP 401 with resource_metadata challenge, got {unauth.status_code}",
            docs_href="https://docs.lumoauth.dev/mcp/resource-metadata",
        )
        sys.exit(1)

    metadata_url = meta_match.group(1)
    tracer.record(
        step_id="first-call",
        title="The agent calls the MCP server without a token",
        state="done",
        request={"method": "POST", "url": mcp_url},
        status=unauth.status_code,
        note=f"The MCP server answered 401 and pointed to its RFC 9728 protected resource metadata ({metadata_url}).",
        data={"wwwAuthenticate": www_authenticate},
        docs_href="https://docs.lumoauth.dev/mcp/resource-metadata",
    )

    resolved_meta_url, meta_status, meta_body = fetch_protected_resource_metadata(metadata_url, mcp_url)
    resource_uri = meta_body["resource"]
    tracer.record(
        step_id="discover-metadata",
        title="The agent discovers the authorization server and Resource URI",
        state="done",
        request={"method": "GET", "url": resolved_meta_url},
        status=meta_status,
        note="The metadata names LumoAuth as the authorization server and gives the exact Resource URI for the token audience.",
        data={
            "resource": resource_uri,
            "authorization_servers": meta_body.get("authorization_servers"),
            "scopes_supported": meta_body.get("scopes_supported"),
        },
        docs_href="https://docs.lumoauth.dev/mcp/resource-metadata",
    )

    # ── Flow 2: Token (client credentials + RFC 8707 MCP token exchange) ─
    agent = LumoAuthAgent()
    if not agent.authenticate():
        raise SystemExit("Agent authentication failed. Check AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.")

    mcp_credential = agent.get_mcp_credential(resource_uri)
    mcp_token = mcp_credential.access_token
    tracer.record(
        step_id="mint-token",
        title="The agent obtains a resource-bound token for the Invoices MCP server",
        state="done",
        request={"method": "POST", "url": f"{lumo_url}/orgs/{org_id}/api/v1/oauth/token"},
        status=200,
        note=f"LumoAuth issued a short-lived at+jwt token whose audience is {resource_uri} and whose scope covers invoices:read only.",
        token=mcp_token,
        docs_href="https://docs.lumoauth.dev/oauth/resource-indicators",
    )

    # ── Flow 3: Read (list_invoices + get_invoice) ──────────────────────
    target_invoice: dict[str, Any] = {"id": target_invoice_id, "customer": "Acme", "amountUsd": 120}
    async with Client(StreamableHttpTransport(mcp_url, auth=mcp_token)) as client:
        listed = await client.call_tool("list_invoices", {})
        list_payload = json.loads(tool_text(listed) or "{}")
        tracer.record(
            step_id="read-invoices",
            title="The agent calls list_invoices with its scoped token",
            state="done",
            request={"method": "POST", "url": f"{mcp_url} (tools/call: list_invoices)"},
            status=200,
            note="The MCP server verified the JWT signature, issuer, audience, and invoices:read scope locally against LumoAuth JWKS.",
            data={
                "caller": list_payload.get("caller"),
                "count": len(list_payload.get("invoices", [])),
                "invoices": [
                    f"{inv['id']} (${inv['amountUsd']}, {inv['status']})"
                    for inv in list_payload.get("invoices", [])
                ],
            },
            docs_href="https://docs.lumoauth.dev/mcp/authorization-flow",
        )

        single = await client.call_tool("get_invoice", {"invoice_id": target_invoice_id})
        single_raw = tool_text(single)
        if single_raw:
            target_invoice = json.loads(single_raw)

    # A refund happens once. Do not ask a person to approve one that cannot run.
    if target_invoice.get("status", "paid") != "paid":
        tracer.record(
            step_id="not-refundable",
            title=f'{target_invoice["id"]} has the status "{target_invoice["status"]}", so there is nothing to refund',
            state="done",
            note=(
                "The agent stops before it asks for an approval. Restart the MCP server to reset its "
                "invoices, or set INVOICE_ID to another paid invoice."
            ),
        )
        tracer.finish()
        return

    # ── Flow 4: Refund refused (Ask API preflight + MCP JIT refusal) ────
    ask_answer = agent.ask(
        "invoices:refund",
        context={
            "invoice_id": target_invoice["id"],
            "amount_usd": target_invoice["amountUsd"],
            "customer": target_invoice["customer"],
        },
    )
    allowed = bool(ask_answer.get("allowed"))
    tracer.record(
        step_id="ask-refund",
        title="The agent checks the Ask API before refunding an invoice",
        state="done" if allowed else "failed",
        request={"method": "POST", "url": f"{lumo_url}/orgs/{org_id}/api/v1/agents/ask"},
        status=200,
        note=(
            "The Ask API allowed invoices:refund."
            if allowed
            else f"The Ask API denied invoices:refund (decided by {ask_answer.get('decided_by', 'policy')}): the agent lacks that standing capability."
        ),
        error=None if allowed else ask_answer.get("reason"),
        data={
            "allowed": allowed,
            "decided_by": ask_answer.get("decided_by"),
            "audit_id": ask_answer.get("audit_id"),
        },
        docs_href="https://docs.lumoauth.dev/agents/ask-api",
    )

    needed_detail: dict[str, Any] = {
        "type": "payment_initiation",
        "actions": ["refund"],
        "identifier": target_invoice["id"],
    }
    _, refusal_text, hint = await call_refund(
        mcp_url,
        mcp_token,
        target_invoice["id"],
        reason=f"Duplicate charge for {target_invoice['customer']} (ticket #4429).",
    )
    if hint:
        needed_detail = hint

    tracer.record(
        step_id="mcp-refund-refused",
        title="The MCP server also refuses refund_invoice without approval",
        state="failed" if refusal_text else "done",
        request={"method": "POST", "url": f"{mcp_url} (tools/call: refund_invoice)"},
        status=200,
        note="The MCP server returned an RFC 9396 authorization_details_hint naming the exact invoice approval needed.",
        error=refusal_text,
        data={"authorization_details_hint": needed_detail},
        docs_href="https://docs.lumoauth.dev/agents/jit",
    )

    # ── Flow 5: Approval (JIT task + human-in-the-loop inbox) ───────────
    jit = JITContext(agent)
    task_id = jit.create_task(
        name=f"Refund {target_invoice['id']} (${target_invoice['amountUsd']} to {target_invoice['customer']})",
        task_type="finance",
    )
    approvals_url = portal_url("approvals")
    # In JSON mode, stdout holds only the trace.
    say = sys.stderr if json_mode else sys.stdout
    print("Waiting for human approval in the LumoAuth portal:", file=say)
    print(f"  Open {approvals_url}", file=say)
    print(
        f"  Approve the pending refund request for {target_invoice['id']} (${target_invoice['amountUsd']}).\n",
        file=say,
        flush=True,
    )

    jit_token: str | None = None
    try:
        request_res = jit.request_permission(
            needed_detail,
            justification=(
                f"Customer {target_invoice['customer']} was charged twice on {target_invoice['id']} "
                f"(${target_invoice['amountUsd']}, support ticket #4429)."
            ),
            ttl=300,
            wait_for_approval=True,
            poll_interval=3,
            poll_timeout=300,
        )

        if request_res.get("status") != "approved":
            tracer.record(
                step_id="jit-approval",
                title="The finance lead reviews the refund request in the approvals inbox",
                state="failed",
                request={"method": "POST", "url": f"{lumo_url}/orgs/{org_id}/api/v1/jit/request"},
                status=201,
                error=f"Request {request_res.get('request_id')} ended with status \"{request_res.get('status')}\".",
                data={
                    "taskId": task_id,
                    "requestId": request_res.get("request_id"),
                    "status": request_res.get("status"),
                },
                docs_href="https://docs.lumoauth.dev/agents/jit",
            )
            # No approval, no refund. The agent does not call refund_invoice again.
        else:
            request_id = request_res["request_id"]
            jit_token = jit.get_token(request_id)
            tracer.record(
                step_id="jit-approval",
                title="The finance lead approves the refund and LumoAuth issues a single-invoice JIT token",
                state="done",
                request={"method": "POST", "url": f"{lumo_url}/orgs/{org_id}/api/v1/jit/request/{request_id}/token"},
                status=200,
                note="LumoAuth issued a short-lived JIT token bound to this agent, this task, and this single invoice ID.",
                token=jit_token,
                data={"taskId": task_id, "requestId": request_id, "status": request_res["status"]},
                docs_href="https://docs.lumoauth.dev/agents/jit",
            )

            # ── Flow 6: Refund (approved tool call + isolation check) ───────
            ok_text, err_text, _ = await call_refund(
                mcp_url,
                mcp_token,
                target_invoice["id"],
                reason=f"Approved refund for {target_invoice['customer']} (ticket #4429).",
                jit_token=jit_token,
            )
            tracer.record(
                step_id="refund-approved",
                title=f"The agent retries refund_invoice for {target_invoice['id']} with the JIT token",
                state="done" if ok_text else "failed",
                request={"method": "POST", "url": f"{mcp_url} (tools/call: refund_invoice)"},
                status=200,
                note="The MCP server verified both the MCP access token and X-LumoAuth-Jit-Token, matched the caller and invoice ID, and issued the refund.",
                data=json.loads(ok_text) if ok_text else {"error": err_text},
                docs_href="https://docs.lumoauth.dev/agents/jit",
            )

            _, second_err, _ = await call_refund(mcp_url, mcp_token, other_invoice_id, jit_token=jit_token)
            tracer.record(
                step_id="refund-isolation",
                title=f"The same JIT token cannot refund a different invoice ({other_invoice_id})",
                state="done" if second_err else "failed",
                request={"method": "POST", "url": f"{mcp_url} (tools/call: refund_invoice {other_invoice_id})"},
                status=200,
                note=(
                    f"The MCP server refused {other_invoice_id} because the approval covers {target_invoice['id']} only."
                    if second_err
                    else f"Unexpectedly allowed refund of {other_invoice_id}."
                ),
                error=second_err,
                docs_href="https://docs.lumoauth.dev/agents/jit",
            )
    finally:
        jit.complete_task()
        tracer.record(
            step_id="complete-task",
            title=(
                "The agent completes the JIT task to revoke the temporary token"
                if jit_token
                else "The agent completes the JIT task"
            ),
            state="done",
            request={"method": "POST", "url": f"{lumo_url}/orgs/{org_id}/api/v1/jit/task/{task_id}/complete"},
            status=200,
            note="Ending the task revokes every JIT token issued for it.",
            docs_href="https://docs.lumoauth.dev/agents/jit",
        )

    # The token has minutes left before it expires, but its task is over.
    if jit_token:
        _, late_err, _ = await call_refund(mcp_url, mcp_token, target_invoice["id"], jit_token=jit_token)
        refused_as_ended = bool(late_err and "no longer active" in late_err)
        tracer.record(
            step_id="revoked-token",
            title="The revoked JIT token is refused although it has not expired",
            state="done" if refused_as_ended else "failed",
            request={"method": "POST", "url": f"{mcp_url} (tools/call: refund_invoice)"},
            status=200,
            note="The MCP server asks LumoAuth before each refund whether the approval is still live (token introspection).",
            error=late_err,
            docs_href="https://docs.lumoauth.dev/oauth/introspect",
        )

    # Optional audit log lookup when LUMOAUTH_API_KEY (with admin:audit:read) is present.
    audit_url = f"{lumo_url}/orgs/{org_id}/api/v1/admin/audit-logs"
    api_key = os.environ.get("LUMOAUTH_API_KEY", "").strip()
    if is_configured(api_key):
        audit_resp = requests.get(
            audit_url,
            # The name finds the agent's own entries and the approver's decision about it.
            params={"search": AGENT_NAME, "from": run_started_at, "limit": 20},
            headers={"X-API-Key": api_key, "Accept": "application/json"},
            timeout=10,
        )
        if audit_resp.ok:
            rows = audit_resp.json().get("data", [])
            events = [
                {
                    "id": row.get("id"),
                    "eventType": row.get("eventType"),
                    "status": row.get("status"),
                    "createdAt": row.get("createdAt"),
                }
                for row in rows
            ]
            tracer.record(
                step_id="audit-logs",
                title="The audit log holds the tokens, the refusal, the decision, and the end of the task",
                state="done",
                request={"method": "GET", "url": audit_resp.url},
                status=audit_resp.status_code,
                note=f"Found {len(events)} audit event(s) for {AGENT_NAME}. Open {portal_url('audit-logs')} to inspect them in the portal.",
                data={"events": events},
                docs_href="https://docs.lumoauth.dev/user-guide/compliance/audit-logs",
            )
        else:
            tracer.record(
                step_id="audit-logs",
                title="Inspect the linked audit log in the LumoAuth portal",
                state="done",
                request={"method": "GET", "url": audit_resp.url},
                status=audit_resp.status_code,
                note=(
                    f"Audit API lookup returned HTTP {audit_resp.status_code} "
                    f"(grant admin:audit:read on LUMOAUTH_API_KEY to query it here). "
                    f"Search for {AGENT_NAME} in {portal_url('audit-logs')}."
                ),
                docs_href="https://docs.lumoauth.dev/user-guide/compliance/audit-logs",
            )
    else:
        tracer.record(
            step_id="audit-logs",
            title="Inspect the linked audit log in the LumoAuth portal",
            state="done",
            note=f"Open {portal_url('audit-logs')} and search for {AGENT_NAME} to view every step.",
            docs_href="https://docs.lumoauth.dev/user-guide/compliance/audit-logs",
        )

    tracer.finish()


if __name__ == "__main__":
    try:
        asyncio.run(run())
    except KeyboardInterrupt:
        sys.exit(130)
