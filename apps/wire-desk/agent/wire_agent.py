#!/usr/bin/env python3
"""Wire Desk — LangGraph treasury agent with LumoAuth push approvals, JIT RAR
tokens, DPoP binding, budget reporting, and OpenTelemetry trace correlation.

Graph structure:
    START -> plan -> (needs_approval?) -> ask_human -> (approved?) -> send_wire -> plan -> END
                                                   \\-> (denied/expired) -> cancel -> plan -> END

Run:
    python3 agent/wire_agent.py
    python3 agent/wire_agent.py --request 'Pay Bluepeak Supplies invoice INV-7741 for $4,500.'
    python3 agent/wire_agent.py --demo-plan
    python3 agent/wire_agent.py --check
"""

from __future__ import annotations

import argparse
import datetime as dt
import importlib.util
import json
import os
import pathlib
import re
import sys
import time
from decimal import Decimal, ROUND_HALF_UP
from typing import Any

import requests
from langchain_core.messages import AIMessage, ToolMessage
from langchain_core.tools import tool
from langgraph.graph import END, START, MessagesState, StateGraph
from opentelemetry import trace as otel_trace
from opentelemetry.instrumentation.requests import RequestsInstrumentor
from opentelemetry.sdk.trace import TracerProvider

from lumoauth import LumoAuthAgent, require_approval
from lumoauth.errors import (
    LumoAuthApiError,
    LumoAuthApprovalNotDeliveredError,
    LumoAuthBudgetExceededError,
    LumoAuthRateLimitError,
)

# Load sibling `trace.py` explicitly so it never collides with Python's stdlib `trace` module.
_TRACE_SPEC = importlib.util.spec_from_file_location(
    "wire_desk_trace", pathlib.Path(__file__).resolve().with_name("trace.py")
)
assert _TRACE_SPEC is not None and _TRACE_SPEC.loader is not None
_TRACE_MOD = importlib.util.module_from_spec(_TRACE_SPEC)
_TRACE_SPEC.loader.exec_module(_TRACE_MOD)
FlowTracer = _TRACE_MOD.FlowTracer
current_trace_context = _TRACE_MOD.current_trace_context

APP_ROOT = pathlib.Path(__file__).resolve().parent.parent
PLACEHOLDERS = {
    "",
    "REPLACE_ME",
    "your-org-slug",
    "lmk_REPLACE_ME",
    "agt_REPLACE_ME",
    "mcp_REPLACE_ME",
}

DEFAULT_REQUEST = "Pay Bluepeak Supplies invoice INV-7741 for $4,500."
SYSTEM_PROMPT = (
    "You are the Northwind Labs treasury assistant. You pay supplier invoices by calling "
    "wire_transfer with the exact vendor name, amount, currency (default USD), and invoice ID. "
    "Say that a wire was sent only when the result of the tool says so. "
    "If a wire transfer is denied, expired, or refused, never retry it; tell the treasurer why."
)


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
    base = os.environ.get("LUMOAUTH_URL", "https://app.lumoauth.dev").rstrip("/")
    org = os.environ.get("LUMOAUTH_ORG_ID", "").strip()
    slug = org if is_configured(org) else "<org>"
    suffix = f"/{segment.lstrip('/')}" if segment else ""
    return f"{base}/orgs/{slug}/portal{suffix}"


def account_url() -> str:
    base = os.environ.get("LUMOAUTH_URL", "https://app.lumoauth.dev").rstrip("/")
    org = os.environ.get("LUMOAUTH_ORG_ID", "").strip()
    slug = org if is_configured(org) else "<org>"
    return f"{base}/orgs/{slug}/account"


def check_config(*, require_openai: bool) -> list[dict[str, str]]:
    """Return missing settings with direct portal links."""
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
                "help": f"Run `npm run seed` or register Wire Agent at {portal_url('agents')}",
            }
        )
    if not is_configured(os.environ.get("AGENT_CLIENT_SECRET")):
        missing.append(
            {
                "name": "AGENT_CLIENT_SECRET",
                "help": f"Run `npm run seed` or rotate credentials at {portal_url('agents')}",
            }
        )
    if not is_configured(os.environ.get("APPROVER_EMAIL")):
        missing.append(
            {
                "name": "APPROVER_EMAIL",
                "help": (
                    "Set the treasurer email whose phone is enrolled in the LumoAuth app "
                    f"({account_url()})."
                ),
            }
        )
    if require_openai and not is_configured(os.environ.get("OPENAI_API_KEY")):
        missing.append(
            {
                "name": "OPENAI_API_KEY",
                "help": (
                    "Set your OpenAI API key in .env, or pass `--demo-plan` to test the "
                    "full LumoAuth flow without calling OpenAI."
                ),
            }
        )
    return missing


def quantize_amount(amount: int | float | str | Decimal) -> str:
    dec = Decimal(str(amount)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    return f"{dec:.2f}"


def normalize_vendor(vendor: str) -> str:
    return " ".join(vendor.strip().split())


def build_wire_authorization_details(
    *,
    invoice: str,
    vendor: str,
    amount: int | float | str,
    currency: str,
    payments_resource_uri: str,
) -> dict[str, Any]:
    """Build the canonical RFC 9396 authorization_details object for LumoAuth JIT.

    Uses only the RFC 9396 common fields accepted by LumoAuth (`type`, `actions`,
    `identifier`, `locations`, `datatypes`) while binding the exact amount,
    currency, recipient, and invoice.
    """
    amount_str = quantize_amount(amount)
    vendor_norm = normalize_vendor(vendor)
    invoice_norm = invoice.strip()
    currency_norm = currency.strip().upper()
    return {
        "type": "payment",
        "actions": ["transfer"],
        "identifier": f"wire:{invoice_norm}",
        "locations": [f"{payments_resource_uri.rstrip('/')}/wires"],
        "datatypes": [
            f"amount:{currency_norm}:{amount_str}",
            f"recipient:{vendor_norm}",
            f"invoice:{invoice_norm}",
        ],
    }


def parse_demo_wire_request(prompt: str) -> dict[str, Any]:
    """Extract vendor, invoice, and amount from a natural prompt for `--demo-plan`."""
    inv_match = re.search(r"\b([A-Z]{2,5}-\d{3,10})\b", prompt)
    invoice = inv_match.group(1) if inv_match else "INV-7741"

    amt_match = re.search(r"\$\s*([\d,]+(?:\.\d{1,2})?)", prompt)
    if amt_match:
        amount = float(amt_match.group(1).replace(",", ""))
    else:
        amount = 4500.00

    vendor_match = re.search(r"Pay\s+(.+?)\s+invoice\b", prompt, flags=re.IGNORECASE)
    vendor = normalize_vendor(vendor_match.group(1)) if vendor_match else "Bluepeak Supplies"

    return {
        "vendor": vendor,
        "amount": amount,
        "currency": "USD",
        "invoice": invoice,
    }


@tool
def wire_transfer(vendor: str, amount: float, invoice: str, currency: str = "USD") -> str:
    """Ask for one supplier wire. The treasurer approves it before it is sent."""
    return (
        f"Planned wire of {currency} {quantize_amount(amount)} to {vendor} "
        f"for invoice {invoice}."
    )


class WireState(MessagesState):
    decision: str
    jit_task_id: str
    jit_request_id: str
    jit_token: str
    rar_details: dict[str, Any]
    wire_result: dict[str, Any]
    trace_id: str


def build_wire_graph(
    *,
    agent: LumoAuthAgent,
    tracer: FlowTracer,
    approver_email: str,
    payments_api_url: str,
    payments_resource_uri: str,
    approval_timeout_s: float,
    approval_mode: str,
    demo_plan: bool,
):
    """Compile the LangGraph workflow: plan -> ask_human -> send_wire | cancel."""
    llm = None
    if not demo_plan:
        from langchain_openai import ChatOpenAI

        model_name = os.environ.get("OPENAI_MODEL", "").strip() or "gpt-6-luna"
        base_url = os.environ.get("OPENAI_BASE_URL", "").strip() or "https://api.openai.com/v1"
        chat = ChatOpenAI(model=model_name, base_url=base_url, use_responses_api=True, timeout=600)
        llm = chat.bind_tools([wire_transfer], parallel_tool_calls=False)

    lumo_url = agent.base_url.rstrip("/")
    org_id = agent.org_id

    def plan(state: WireState) -> dict[str, Any]:
        traceparent, trace_id = current_trace_context()

        if agent.is_budget_exhausted():
            budget = agent.get_budget_status()
            tracer.record(
                step_id="budget-exhausted",
                title="Wire Agent stopped because its daily budget is spent",
                state="failed",
                trace_id=trace_id,
                error="Daily token or cost budget exhausted before calling the model.",
                data=budget,
                docs_href="https://docs.lumoauth.dev/agents/registry#budgets",
            )
            return {
                "messages": [
                    AIMessage(
                        content=(
                            "I cannot plan this wire transfer because Wire Agent's daily budget "
                            "in LumoAuth is exhausted."
                        )
                    )
                ],
                "trace_id": trace_id or "",
            }

        last_msg = state["messages"][-1]
        if demo_plan:
            if isinstance(last_msg, ToolMessage):
                ai_msg = AIMessage(content=f"Wire Desk result: {last_msg.content}")
                reported_tokens = 180
                reported_cost = 0.0002
            else:
                parsed = parse_demo_wire_request(str(last_msg.content))
                ai_msg = AIMessage(
                    content="",
                    tool_calls=[
                        {
                            "id": f"call_wire_{parsed['invoice']}",
                            "name": "wire_transfer",
                            "args": parsed,
                            "type": "tool_call",
                        }
                    ],
                )
                reported_tokens = 320
                reported_cost = 0.0004
        else:
            assert llm is not None
            # After a refusal the model gets no tool, so it cannot ask the treasurer again and again.
            refused = state["decision"] not in ("", "approved")
            ai_msg = (chat if refused else llm).invoke([("system", SYSTEM_PROMPT), *state["messages"]])
            if len(ai_msg.tool_calls) > 1:  # One wire, one approval: keep the first call only.
                ai_msg = AIMessage(
                    content=ai_msg.text, tool_calls=ai_msg.tool_calls[:1], usage_metadata=ai_msg.usage_metadata
                )
            usage = getattr(ai_msg, "usage_metadata", None) or {}
            reported_tokens = int(usage.get("total_tokens") or 350)
            reported_cost = round(reported_tokens * 0.0000015, 6)

        # Report model token usage and cost to LumoAuth's agent budget ledger.
        try:
            usage_res = agent.report_usage(tokens=reported_tokens, cost_usd=reported_cost)
            budget_after = usage_res.get("budget") or agent.get_budget_status()
            tracer.record(
                step_id="plan-budget",
                title="Wire Agent reported model usage against its daily budget",
                state="done",
                request={
                    "method": "POST",
                    "url": f"{lumo_url}/orgs/{org_id}/api/v1/agents/me/usage",
                },
                status=200,
                trace_id=trace_id,
                note=(
                    f"Reported {reported_tokens} tokens (${reported_cost:.4f}). "
                    "LumoAuth tracks usage in UTC windows and refuses calls with 429 once spent."
                ),
                data={
                    "reported_tokens": reported_tokens,
                    "tokens_used_today": budget_after.get("tokens_used_today"),
                    "max_tokens_per_day": budget_after.get("max_tokens_per_day"),
                    "exhausted": budget_after.get("exhausted"),
                },
                docs_href="https://docs.lumoauth.dev/agents/registry#budgets",
            )
        except (LumoAuthBudgetExceededError, LumoAuthRateLimitError) as exc:
            tracer.record(
                step_id="plan-budget",
                title="LumoAuth refused usage reporting because the budget limit was reached",
                state="failed",
                request={
                    "method": "POST",
                    "url": f"{lumo_url}/orgs/{org_id}/api/v1/agents/me/usage",
                },
                status=exc.status_code or 429,
                trace_id=trace_id,
                error=str(exc),
                docs_href="https://docs.lumoauth.dev/agents/registry#budgets",
            )
            return {
                "messages": [
                    AIMessage(content="Wire Agent stopped because its LumoAuth budget was exceeded.")
                ],
                "trace_id": trace_id or "",
            }

        # When the model plans a wire transfer, record a preflight Ask API check for `wires:plan`.
        if getattr(ai_msg, "tool_calls", None):
            call_args = ai_msg.tool_calls[0]["args"]
            ask_res = agent.ask(
                "wires:plan",
                context={
                    "vendor": call_args.get("vendor"),
                    "amount": call_args.get("amount"),
                    "currency": call_args.get("currency", "USD"),
                    "invoice": call_args.get("invoice"),
                },
                traceparent=traceparent,
            )
            tracer.record(
                step_id="plan-ask",
                title="Wire Agent planned the wire and confirmed its `wires:plan` capability",
                state="done" if ask_res.get("allowed") else "failed",
                request={"method": "POST", "url": f"{lumo_url}/orgs/{org_id}/api/v1/agents/ask"},
                status=200,
                trace_id=trace_id,
                note=(
                    "The model requested `wire_transfer`. The graph pauses before execution "
                    "because Wire Agent holds `wires:plan` only — never standing permission to send."
                ),
                data={
                    "allowed": ask_res.get("allowed"),
                    "audit_id": ask_res.get("audit_id"),
                    "planned_wire": call_args,
                },
                docs_href="https://docs.lumoauth.dev/agents/ask-api",
            )

        return {"messages": [ai_msg], "trace_id": trace_id or ""}

    def needs_approval(state: WireState) -> str:
        last = state["messages"][-1]
        return "ask_human" if getattr(last, "tool_calls", None) else END

    def ask_human(state: WireState) -> dict[str, Any]:
        _, trace_id = current_trace_context()
        call_args = state["messages"][-1].tool_calls[0]["args"]
        vendor = normalize_vendor(str(call_args["vendor"]))
        amount = float(call_args["amount"])
        currency = str(call_args.get("currency") or "USD").strip().upper()
        invoice = str(call_args["invoice"]).strip()
        amount_str = quantize_amount(amount)
        impact = "critical" if amount >= 10000 else "high"
        rar_details = build_wire_authorization_details(
            invoice=invoice,
            vendor=vendor,
            amount=amount_str,
            currency=currency,
            payments_resource_uri=payments_resource_uri,
        )


        # Step A: Push approval on the treasurer's enrolled phone (up to 120 seconds).
        if approval_mode != "jit":
            push_task_id = f"wire-{invoice}-{time.strftime('%H%M%S')}"
            reason = f"Wire {currency} {amount_str} to {vendor} for invoice {invoice}"
            if not tracer.as_json:
                print(
                    f"Waiting for {approver_email} to answer on their phone "
                    f"({int(approval_timeout_s)}s): {reason}",
                    flush=True,
                )
            try:
                push_result = require_approval(
                    agent,
                    task_id=push_task_id,
                    reason=reason,
                    on_behalf_of=approver_email,
                    impact=impact,
                    meta={
                        "action": "wire-transfer",
                        "vendor": vendor,
                        "amount": f"{currency} {amount_str}",
                        "invoice": invoice,
                        "resource": f"{payments_resource_uri}/wires",
                    },
                    timeout_s=approval_timeout_s,
                )
                decision = "expired" if push_result.status == "pending" else push_result.status
                tracer.record(
                    step_id="push-approval",
                    title=f"Treasurer phone push approval returned `{decision}`",
                    state="done" if decision == "approved" else "failed",
                    request={
                        "method": "POST",
                        "url": f"{lumo_url}/orgs/{org_id}/api/v1/agents/me/approvals",
                    },
                    status=201,
                    trace_id=trace_id,
                    note=(
                        f"LumoAuth sent the prompt to the treasurer's phone with impact `{impact}`, "
                        f"amount `{currency} {amount_str}`, and vendor `{vendor}`. "
                        "The phone signs the answer with its own key."
                    ),
                    error=None if decision == "approved" else f"Push approval outcome: {decision}",
                    data={
                        "status": decision,
                        "task_id": push_result.task_id,
                        "impact": push_result.impact or impact,
                        "approved_by": push_result.approved_by,
                        "responded_at": push_result.responded_at,
                    },
                    docs_href="https://docs.lumoauth.dev/agents/push-approval",
                )
                if decision != "approved":
                    return {
                        "decision": decision,
                        "rar_details": rar_details,
                    }
            except LumoAuthApprovalNotDeliveredError as exc:
                tracer.record(
                    step_id="push-approval",
                    title="Push approval was not delivered: treasurer has no enrolled phone",
                    state="failed",
                    request={
                        "method": "POST",
                        "url": f"{lumo_url}/orgs/{org_id}/api/v1/agents/me/approvals",
                    },
                    status=exc.status_code or 202,
                    trace_id=trace_id,
                    note=(
                        f"Enroll the LumoAuth mobile app for {approver_email} at {account_url()} "
                        "(My account -> Sign-in & security -> Add a sign-in method -> LumoAuth app)."
                    ),
                    error=f"not_delivered ({exc.reason})",
                    docs_href="https://docs.lumoauth.dev/agents/mobile-approvals",
                )
                return {
                    "decision": f"not_delivered ({exc.reason})",
                    "rar_details": rar_details,
                }

        # Step B: Mint a short-lived RFC 9396 JIT token bound to this exact wire
        # (uses `agent.jit`, which inherits Wire Agent's DPoP-bound HTTP client).
        task = agent.jit.create_task(
            name=f"Wire {invoice} ({currency} {amount_str} to {vendor})",
            task_type="treasury",
        )
        jit_task_id = task["task_id"]
        jit_req = agent.jit.request(
            jit_task_id,
            rar_details,
            justification=(
                f"Send {currency} {amount_str} wire to {vendor} for invoice {invoice} "
                f"(requested by {approver_email})."
            ),
            ttl=300,
        )
        request_id = jit_req["request_id"]
        jit_status = jit_req.get("status", "pending")

        if jit_status == "pending":
            if not tracer.as_json:
                print(
                    f"Waiting for RFC 9396 JIT approval ({int(approval_timeout_s)}s) "
                    f"in the LumoAuth app or portal inbox: {portal_url('approvals')}",
                    flush=True,
                )
            deadline = time.monotonic() + approval_timeout_s
            while jit_status == "pending" and time.monotonic() < deadline:
                time.sleep(2.0)
                status_body = agent.jit.get_status(request_id)
                jit_status = status_body.get("status", "pending")

        if jit_status == "pending":
            jit_status = "expired"

        if jit_status != "approved":
            try:
                agent.jit.complete_task(jit_task_id)
            except LumoAuthApiError:
                pass
            tracer.record(
                step_id="jit-rar-approval",
                title=f"RFC 9396 JIT permission request ended with `{jit_status}`",
                state="failed",
                request={
                    "method": "POST",
                    "url": f"{lumo_url}/orgs/{org_id}/api/v1/jit/request",
                },
                status=201,
                trace_id=trace_id,
                error=f"JIT approval outcome: {jit_status}",
                data={
                    "task_id": jit_task_id,
                    "request_id": request_id,
                    "authorization_details": rar_details,
                },
                docs_href="https://docs.lumoauth.dev/agents/jit",
            )
            return {
                "decision": jit_status,
                "jit_task_id": "",
                "jit_request_id": request_id,
                "jit_token": "",
                "rar_details": rar_details,
            }

        token_res = agent.jit.get_token(request_id)
        jit_token = token_res["access_token"]
        tracer.record(
            step_id="jit-rar-approval",
            title="LumoAuth issued a short-lived RFC 9396 JIT token for this exact wire",
            state="done",
            request={
                "method": "POST",
                "url": f"{lumo_url}/orgs/{org_id}/api/v1/jit/request/{request_id}/token",
            },
            status=200,
            trace_id=trace_id,
            note=(
                "The JIT JWT carries `permissions.authorization_details` binding the exact "
                f"invoice (`{invoice}`), amount (`{currency} {amount_str}`), and recipient (`{vendor}`)."
            ),
            token=jit_token,
            data={"task_id": jit_task_id, "request_id": request_id},
            docs_href="https://docs.lumoauth.dev/agents/jit",
        )
        return {
            "decision": "approved",
            "jit_task_id": jit_task_id,
            "jit_request_id": request_id,
            "jit_token": jit_token,
            "rar_details": rar_details,
        }

    def route(state: WireState) -> str:
        return "send_wire" if state.get("decision") == "approved" else "cancel"

    def send_wire(state: WireState) -> dict[str, Any]:
        traceparent, trace_id = current_trace_context()
        tool_call = state["messages"][-1].tool_calls[0]
        call_id = tool_call["id"]
        args = tool_call["args"]
        vendor = normalize_vendor(str(args["vendor"]))
        amount_str = quantize_amount(args["amount"])
        currency = str(args.get("currency") or "USD").strip().upper()
        invoice = str(args["invoice"]).strip()

        jit_task_id = state.get("jit_task_id", "")
        jit_token = state.get("jit_token", "")

        try:
            # 1. Exchange Wire Agent's DPoP token for a Payments API resource token (RFC 8693 + 8707 + 9449).
            cred = agent.get_mcp_credential(payments_resource_uri)
            tracer.record(
                step_id="exchange-resource-token",
                title="Wire Agent obtained a DPoP-bound token for the Payments API",
                state="done",
                request={
                    "method": "POST",
                    "url": f"{lumo_url}/orgs/{org_id}/api/v1/oauth/token",
                },
                status=200,
                trace_id=trace_id,
                note=(
                    f"Token exchange bound `aud` to `{payments_resource_uri}` and `cnf.jkt` "
                    f"to Wire Agent's ephemeral ES256 key ({agent.dpop.thumbprint})."
                ),
                token=cred.access_token,
                docs_href="https://docs.lumoauth.dev/oauth/security",
            )

            # 2. Build a single-use DPoP proof for POST /wires and send the wire.
            wire_url = f"{payments_api_url.rstrip('/')}/wires"
            headers = cred.headers("POST", wire_url)
            dpop_proof_jwt = headers.get("DPoP")
            headers["Content-Type"] = "application/json"
            headers["Accept"] = "application/json"
            headers["Idempotency-Key"] = f"wire-{invoice}"
            if jit_token:
                headers["X-LumoAuth-Jit-Token"] = jit_token
            if traceparent:
                headers["traceparent"] = traceparent

            payload = {
                "vendor": vendor,
                "amount": amount_str,
                "currency": currency,
                "invoice": invoice,
                "memo": f"Approved by {approver_email}",
            }
            resp = requests.post(wire_url, headers=headers, json=payload, timeout=15)
            body = resp.json() if resp.content else {}

            if resp.ok and body.get("idempotent_replay"):
                tracer.record(
                    step_id="send-wire",
                    title=f"Payments API paid {invoice} before, so it sent no second wire",
                    state="done",
                    request={"method": "POST", "url": wire_url},
                    status=resp.status_code,
                    trace_id=trace_id,
                    note="The ledger pays each invoice once. Restart the Payments API to reset it.",
                    dpop_proof=dpop_proof_jwt,
                    data={"wire_id": body.get("wire_id"), "executed_at": body.get("executed_at")},
                    docs_href="https://docs.lumoauth.dev/agents/jit",
                )
                msg = f"Invoice {invoice} was already paid with wire {body.get('wire_id')}. No second wire was sent."
                return {
                    "messages": [ToolMessage(content=msg, tool_call_id=call_id)],
                    "wire_result": body,
                }

            if resp.ok:
                tracer.record(
                    step_id="send-wire",
                    title=f"Payments API verified DPoP + RFC 9396 approval and sent wire {body.get('wire_id')}",
                    state="done",
                    request={"method": "POST", "url": wire_url},
                    status=resp.status_code,
                    trace_id=trace_id,
                    note=(
                        "Payments API verified the DPoP proof, matched the exact wire amount "
                        "and vendor in `authorization_details`, and recorded the transfer."
                    ),
                    dpop_proof=dpop_proof_jwt,
                    data={
                        "wire_id": body.get("wire_id"),
                        "invoice": body.get("invoice"),
                        "vendor": body.get("vendor"),
                        "amount": f"{body.get('currency')} {body.get('amount')}",
                        "dpop_thumbprint": body.get("dpop_thumbprint"),
                        "jit_introspected": body.get("jit_introspected"),
                    },
                    docs_href="https://docs.lumoauth.dev/agents/jit-langgraph",
                )
                msg = (
                    f"Wire sent ({body.get('wire_id')}): {currency} {amount_str} to {vendor} "
                    f"for invoice {invoice} (trace_id={trace_id})."
                )
                return {
                    "messages": [ToolMessage(content=msg, tool_call_id=call_id)],
                    "wire_result": body,
                }

            tracer.record(
                step_id="send-wire",
                title="Payments API refused the wire transfer",
                state="failed",
                request={"method": "POST", "url": wire_url},
                status=resp.status_code,
                trace_id=trace_id,
                dpop_proof=dpop_proof_jwt,
                error=body.get("error_description") or body.get("error") or f"HTTP {resp.status_code}",
                data=body,
                docs_href="https://docs.lumoauth.dev/agents/jit",
            )
            return {
                "messages": [
                    ToolMessage(
                        content=f"Payments API refused the wire (HTTP {resp.status_code}): {json.dumps(body)}",
                        tool_call_id=call_id,
                    )
                ],
                "wire_result": body,
            }
        finally:
            if jit_task_id:
                try:
                    agent.jit.complete_task(jit_task_id)
                    tracer.record(
                        step_id="complete-jit-task",
                        title="Wire Agent completed the JIT task and revoked the temporary token",
                        state="done",
                        request={
                            "method": "POST",
                            "url": f"{lumo_url}/orgs/{org_id}/api/v1/jit/task/{jit_task_id}/complete",
                        },
                        status=200,
                        trace_id=trace_id,
                        note="Completing the task immediately revokes the JIT token so it cannot be reused.",
                        docs_href="https://docs.lumoauth.dev/agents/jit",
                    )
                except LumoAuthApiError:
                    pass

    def cancel(state: WireState) -> dict[str, Any]:
        _, trace_id = current_trace_context()
        call_id = state["messages"][-1].tool_calls[0]["id"]
        decision = state.get("decision") or "denied"
        tracer.record(
            step_id="cancel-wire",
            title=f"Wire transfer cancelled ({decision}); Payments API was never called",
            state="done",
            trace_id=trace_id,
            note="The graph returned the refusal to the model instead of entering `send_wire`.",
            data={"decision": decision},
            docs_href="https://docs.lumoauth.dev/agents/push-approval",
        )
        return {
            "messages": [
                ToolMessage(
                    content=f"Wire transfer not sent because approval ended with status: {decision}.",
                    tool_call_id=call_id,
                )
            ]
        }

    builder = StateGraph(WireState)
    builder.add_node("plan", plan)
    builder.add_node("ask_human", ask_human)
    builder.add_node("send_wire", send_wire)
    builder.add_node("cancel", cancel)
    builder.add_edge(START, "plan")
    builder.add_conditional_edges("plan", needs_approval, ["ask_human", END])
    builder.add_conditional_edges("ask_human", route, ["send_wire", "cancel"])
    builder.add_edge("send_wire", "plan")
    builder.add_edge("cancel", "plan")
    return builder.compile()


def fetch_correlated_audit_logs(
    *,
    lumo_url: str,
    org_id: str,
    trace_id: str | None,
    started_at: str,
    tracer: FlowTracer,
) -> None:
    """Optionally read LumoAuth audit entries tied to this run's W3C trace ID."""
    api_key = os.environ.get("LUMOAUTH_API_KEY", "").strip()
    audit_portal = portal_url("audit-logs")
    if not trace_id or not is_configured(api_key):
        tracer.record(
            step_id="audit-logs",
            title="Inspect the correlated trace in the LumoAuth audit log",
            state="done",
            trace_id=trace_id,
            note=(
                f"Open {audit_portal} and filter by trace ID `{trace_id}` "
                "(or set LUMOAUTH_API_KEY with `admin:audit:read` to print rows here)."
            ),
            docs_href="https://docs.lumoauth.dev/agents/tracing",
        )
        return

    audit_url = f"{lumo_url}/orgs/{org_id}/api/v1/admin/audit-logs"
    try:
        resp = requests.get(
            audit_url,
            params={"traceId": trace_id, "from": started_at, "limit": 15},
            headers={"X-API-Key": api_key, "Accept": "application/json"},
            timeout=10,
        )
    except requests.RequestException as exc:
        tracer.record(
            step_id="audit-logs",
            title="Could not query LumoAuth audit logs",
            state="failed",
            request={"method": "GET", "url": audit_url},
            trace_id=trace_id,
            error=str(exc),
            docs_href="https://docs.lumoauth.dev/user-guide/compliance/audit-logs",
        )
        return

    if resp.ok:
        rows = resp.json().get("data", [])
        summary = [
            {
                "eventType": r.get("eventType"),
                "status": r.get("status"),
                "traceId": r.get("traceId"),
                "createdAt": r.get("createdAt"),
            }
            for r in rows
        ]
        tracer.record(
            step_id="audit-logs",
            title=f"LumoAuth audit log correlated {len(summary)} event(s) for trace {trace_id[:8]}…",
            state="done",
            request={"method": "GET", "url": resp.url},
            status=resp.status_code,
            trace_id=trace_id,
            note=(
                "Every agent call carried the same W3C `traceparent`. The treasurer answered on "
                f"another device, so search for `Wire Agent` in {audit_portal} to see the decisions too."
            ),
            data={"events": summary},
            docs_href="https://docs.lumoauth.dev/agents/tracing",
        )
    else:
        tracer.record(
            step_id="audit-logs",
            title="Inspect correlated audit events in the LumoAuth portal",
            state="done",
            request={"method": "GET", "url": resp.url},
            status=resp.status_code,
            trace_id=trace_id,
            note=(
                f"Audit API answered HTTP {resp.status_code} (grant `admin:audit:read` to "
                f"LUMOAUTH_API_KEY to query here). Open {audit_portal} and search `{trace_id}`."
            ),
            docs_href="https://docs.lumoauth.dev/user-guide/compliance/audit-logs",
        )


def run_check_mode(payments_api_url: str, demo_plan: bool) -> None:
    missing = check_config(require_openai=not demo_plan)
    print("Wire Desk (LangGraph agent) — configuration check\n")
    print(f"  LUMOAUTH_URL:              {os.environ.get('LUMOAUTH_URL', 'https://app.lumoauth.dev')}")
    print(f"  LUMOAUTH_ORG_ID:           {os.environ.get('LUMOAUTH_ORG_ID') or '(missing)'}")
    print(f"  AGENT_CLIENT_ID:           {os.environ.get('AGENT_CLIENT_ID') or '(missing)'}")
    print(
        f"  AGENT_CLIENT_SECRET:       "
        f"{'(set)' if is_configured(os.environ.get('AGENT_CLIENT_SECRET')) else '(missing)'}"
    )
    print(f"  APPROVER_EMAIL:            {os.environ.get('APPROVER_EMAIL') or '(missing)'}")
    print(f"  PAYMENTS_API_URL:          {payments_api_url}")
    print(f"  APPROVAL_MODE:             {os.environ.get('APPROVAL_MODE', 'push+jit')}")
    print(f"  APPROVAL_TIMEOUT_S:        {os.environ.get('APPROVAL_TIMEOUT_S', '120')}")

    try:
        health = requests.get(f"{payments_api_url.rstrip('/')}/health", timeout=5)
        print(f"  Payments API /health:      HTTP {health.status_code} ({health.json().get('status')})")
    except Exception:
        print(f"  Payments API /health:      not reachable at {payments_api_url} (start with `npm run dev`)")

    if missing:
        print("\nMissing required settings:", file=sys.stderr)
        for item in missing:
            print(f"  - {item['name']}: {item['help']}", file=sys.stderr)
        sys.exit(1)

    print("\nAll required settings are present. Run `npm run agent` (or `npm run agent:demo`).")


def main() -> None:
    load_dotenv()

    parser = argparse.ArgumentParser(description="Wire Desk LangGraph treasury agent")
    parser.add_argument("--request", default=DEFAULT_REQUEST, help="Payment instruction for the agent.")
    parser.add_argument("--check", action="store_true", help="Validate configuration and exit.")
    parser.add_argument(
        "--demo-plan",
        action="store_true",
        help="Use a deterministic wire planner instead of calling OpenAI.",
    )
    parser.add_argument("--json", action="store_true", help="Emit the trace as structured JSON.")
    args = parser.parse_args()

    payments_api_url = os.environ.get("PAYMENTS_API_URL", "http://localhost:8001").rstrip("/")
    payments_resource_uri = (
        os.environ.get("PAYMENTS_API_RESOURCE_URI") or payments_api_url
    ).rstrip("/")
    approver_email = os.environ.get("APPROVER_EMAIL", "treasurer@northwind-labs.example").strip()
    approval_timeout_s = float(os.environ.get("APPROVAL_TIMEOUT_S", "120"))
    approval_mode = os.environ.get("APPROVAL_MODE", "push+jit").strip().lower()

    if args.check:
        run_check_mode(payments_api_url, demo_plan=args.demo_plan)
        return

    missing = check_config(require_openai=not args.demo_plan)
    if missing:
        print("Wire Desk agent cannot start because required settings are missing:\n", file=sys.stderr)
        for item in missing:
            print(f"  - Missing {item['name']}", file=sys.stderr)
            print(f"    {item['help']}", file=sys.stderr)
        print("\nCopy .env.example to .env, run `npm run seed`, and start the agent again.", file=sys.stderr)
        sys.exit(1)

    # Configure OpenTelemetry so every outbound `requests` call carries `traceparent`.
    provider = TracerProvider()
    otel_trace.set_tracer_provider(provider)
    RequestsInstrumentor().instrument()
    otel = otel_trace.get_tracer("wire-desk-agent")

    started_at = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    flow_tracer = FlowTracer("How this works — Wire Desk (LangGraph agent)", as_json=args.json)

    try:
        with otel.start_as_current_span("wire-desk-run"):
            _, run_trace_id = current_trace_context()

            # 1. Authenticate Wire Agent with an ephemeral ES256 DPoP key (RFC 9449).
            agent = LumoAuthAgent(dpop=True)
            if not agent.authenticate():
                flow_tracer.record(
                    step_id="authenticate",
                    title="Wire Agent failed to authenticate with DPoP",
                    state="failed",
                    trace_id=run_trace_id,
                    error=(
                        "LumoAuth issued no token; the line above has its answer. HTTP 401: check "
                        "AGENT_CLIENT_ID and AGENT_CLIENT_SECRET in .env. HTTP 429: the budget for today is spent."
                    ),
                    docs_href="https://docs.lumoauth.dev/agents/registry",
                )
                sys.exit(1)

            flow_tracer.record(
                step_id="authenticate",
                title="Wire Agent authenticated with a DPoP-bound client credentials token",
                state="done",
                request={
                    "method": "POST",
                    "url": f"{agent.base_url.rstrip('/')}/orgs/{agent.org_id}/api/v1/oauth/token",
                },
                status=200,
                trace_id=run_trace_id,
                note=(
                    f"Issued token type `{agent.token_type}` bound to ephemeral ES256 key "
                    f"thumbprint `{agent.dpop.thumbprint}`."
                ),
                token=agent.access_token,
                docs_href="https://docs.lumoauth.dev/oauth/security",
            )

            graph = build_wire_graph(
                agent=agent,
                tracer=flow_tracer,
                approver_email=approver_email,
                payments_api_url=payments_api_url,
                payments_resource_uri=payments_resource_uri,
                approval_timeout_s=approval_timeout_s,
                approval_mode=approval_mode,
                demo_plan=args.demo_plan,
            )

            final_state: dict[str, Any] = {}
            for update in graph.stream(
                {
                    "messages": [("user", args.request)],
                    "decision": "",
                    "jit_task_id": "",
                    "jit_request_id": "",
                    "jit_token": "",
                    "rar_details": {},
                    "wire_result": {},
                    "trace_id": run_trace_id or "",
                },
                stream_mode="updates",
            ):
                for node_name, node_out in update.items():
                    final_state.update(node_out)
                    if not args.json:
                        for message in node_out.get("messages", []):
                            if message.text:
                                print(f"[{node_name}] {message.text}\n", flush=True)

            # The text above comes from the model. This line comes from the Payments API.
            if not args.json:
                wire_id = (final_state.get("wire_result") or {}).get("wire_id")
                print(f"Wires paid in this run: {wire_id or 'none'}\n", flush=True)

            fetch_correlated_audit_logs(
                lumo_url=agent.base_url.rstrip("/"),
                org_id=agent.org_id,
                trace_id=run_trace_id,
                started_at=started_at,
                tracer=flow_tracer,
            )
    finally:
        flow_tracer.finish()
        provider.shutdown()


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        sys.exit(130)
