"""Haven: LangGraph support copilot with LumoAuth identity, delegation, AAuth,
OpenTelemetry trace correlation, Ask API checks, and JIT approval workflows.

Can be imported by ``server.py`` (for the Next.js dashboard) or executed
directly from the terminal to walk through a ticket or refund:

    python haven_agent.py --ticket HD-1043 --refund 20
    python haven_agent.py --ticket HD-1042 --refund 400 --wait
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import re
import time
import uuid
from pathlib import Path
from typing import Any, TypedDict

from fastmcp import Client
from fastmcp.client.transports import StreamableHttpTransport
from fastmcp.exceptions import ToolError
from langchain_openai import ChatOpenAI
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.graph import END, START, StateGraph
from langgraph.types import Command, interrupt
from lumoauth import (
    AAuthClient,
    DelegationChain,
    JITContext,
    LumoAuthAgent,
    LumoAuthApiError,
    LumoAuthApprovalNotDeliveredError,
    require_approval,
)
from opentelemetry import trace
from opentelemetry.instrumentation.requests import RequestsInstrumentor
from opentelemetry.sdk.trace import TracerProvider

from tracer import FlowTracer

TICKETING_MCP_URL = os.environ.get("TICKETING_MCP_URL", "http://localhost:8001/mcp")
BILLING_MCP_URL = os.environ.get("BILLING_MCP_URL", "http://localhost:8002/mcp")
AUTO_APPROVE_LIMIT_USD = 100.0

# Initialize process-wide OpenTelemetry tracing so every requests-based SDK call
# to LumoAuth automatically carries a W3C `traceparent` header.
_TRACER_INITIALIZED = False


def init_tracing() -> trace.Tracer:
    global _TRACER_INITIALIZED
    if not _TRACER_INITIALIZED:
        trace.set_tracer_provider(TracerProvider())
        RequestsInstrumentor().instrument()
        _TRACER_INITIALIZED = True
    return trace.get_tracer("havendesk.haven")


def current_traceparent_headers() -> tuple[str | None, dict[str, str]]:
    """Return `(trace_id_hex, {'traceparent': ...})` for the active OpenTelemetry span."""
    span = trace.get_current_span()
    ctx = span.get_span_context() if span else None
    if not ctx or not ctx.is_valid:
        return None, {}
    trace_id = f"{ctx.trace_id:032x}"
    span_id = f"{ctx.span_id:016x}"
    flags = f"{int(ctx.trace_flags):02x}"
    return trace_id, {"traceparent": f"00-{trace_id}-{span_id}-{flags}"}


def load_aauth_client() -> AAuthClient | None:
    """Build Haven's AAuth HTTP-signing client from the generated Ed25519 key."""
    agent_url = os.environ.get("HAVEN_AAUTH_AGENT_URL", "https://haven.northwind-labs.example")
    pem = os.environ.get("AGENT_PRIVATE_KEY", "").strip()
    if not pem:
        key_file = os.environ.get("HAVEN_AAUTH_PRIVATE_KEY_FILE", "../keys/haven-aauth.pem")
        candidate = Path(key_file)
        if not candidate.is_absolute():
            candidate = (Path(__file__).resolve().parent / key_file).resolve()
        if candidate.exists():
            pem = candidate.read_text(encoding="utf-8")
    if not pem:
        return None
    return AAuthClient(agent_url, pem, kid="haven-key-1")


def sign_aauth_envelope(
    aauth: AAuthClient | None,
    method: str,
    target_url: str,
    body: bytes,
    bearer_token: str | None = None,
) -> dict[str, str]:
    """Sign an outbound HTTP request with Haven's Ed25519 key (RFC 9421)."""
    if aauth is None:
        return {}
    auth_header = f"Bearer {bearer_token}" if bearer_token else None
    return aauth.sign_request(method, target_url, body=body, authorization=auth_header)


def build_agent() -> LumoAuthAgent:
    """Create and authenticate Haven using LUMOAUTH_* / AGENT_* environment variables."""
    agent = LumoAuthAgent()
    if not agent.authenticate():
        raise RuntimeError(
            "Haven could not authenticate with LumoAuth. Check AGENT_CLIENT_ID, "
            "AGENT_CLIENT_SECRET, and whether Haven is suspended."
        )
    return agent


def exchange_for_mcp(
    agent: LumoAuthAgent,
    resource_url: str,
    scopes: list[str],
    *,
    user_access_token: str | None,
    session_id: str,
    tracer: FlowTracer,
    step_id: str,
) -> str:
    """Mint an audience-scoped token for one MCP server.

    When a representative's token is present, performs RFC 8693 token exchange
    via ``DelegationChain`` so ``sub`` is the person and ``act.sub`` is Haven.
    """
    if user_access_token:
        chain = DelegationChain(agent)
        chain.set_user_token(session_id, user_access_token)
        token = chain.exchange(session_id, scopes, resource=resource_url)
        subject = DelegationChain.get_subject(token)
        actors = DelegationChain.parse_actor_chain(token)
        tracer.record(
            step_id,
            f"Exchange token for {resource_url}",
            method="POST",
            url=f"/orgs/{agent.org_id}/api/v1/oauth/token",
            status=200,
            note=(
                f"RFC 8693 token exchange issued a delegated JWT: subject {subject}, "
                f"actor {actors[0] if actors else agent.client_id}, scopes {' '.join(scopes)}."
            ),
            token=token,
            docs_path="agents/delegation",
        )
        return token

    token = agent.get_mcp_token(resource_url)
    if not token:
        raise RuntimeError(f"LumoAuth did not issue an MCP token for {resource_url}.")
    tracer.record(
        step_id,
        f"Request MCP token for {resource_url}",
        method="POST",
        url=f"/orgs/{agent.org_id}/api/v1/oauth/token",
        status=200,
        note="Issued an agent-only MCP token bound to this server audience.",
        token=token,
        docs_path="mcp/server-implementation",
    )
    return token


async def call_mcp_tool(
    mcp_url: str,
    token: str,
    tool_name: str,
    arguments: dict[str, Any],
    *,
    jit_token: str | None = None,
    extra_headers: dict[str, str] | None = None,
) -> tuple[Any, dict[str, Any] | None]:
    """Call one FastMCP tool over Streamable HTTP.

    Returns ``(parsed_result, None)`` on success, or ``(None, hint_dict)`` when
    the server responds with ``insufficient_authorization_details``.
    """
    headers: dict[str, str] = dict(extra_headers or {})
    if jit_token:
        headers["X-LumoAuth-Jit-Token"] = jit_token

    async with Client(StreamableHttpTransport(mcp_url, auth=token, headers=headers)) as client:
        try:
            result = await client.call_tool(tool_name, arguments)
            raw = result.content[0].text if result.content else "{}"
            try:
                return json.loads(raw), None
            except json.JSONDecodeError:
                return raw, None
        except ToolError as exc:
            match = re.search(r"authorization_details_hint=(\[.*\]|\{.*\})", str(exc))
            if match:
                parsed = json.loads(match.group(1))
                hint = parsed[0] if isinstance(parsed, list) else parsed
                return None, hint
            raise


def draft_reply_text(ticket: dict[str, Any], invoices: list[dict[str, Any]]) -> str:
    """Generate a tailored support reply with OpenAI when configured, or deterministically."""
    customer = ticket.get("customer_name", "there")
    company = ticket.get("customer_company", "your team")
    invoice_id = ticket.get("invoice_id", "your invoice")
    requested = float(ticket.get("requested_refund_usd") or 0)
    invoice_summary = next((i for i in invoices if i["id"] == invoice_id), invoices[0] if invoices else None)

    if os.environ.get("OPENAI_API_KEY"):
        llm = ChatOpenAI(model=os.environ.get("OPENAI_MODEL", "gpt-4o-mini"), temperature=0.2)
        prompt = (
            "You are Haven, a concise customer support copilot at Havendesk. "
            "Draft a clear 3-sentence reply for the support representative to review. "
            "Mention the invoice ID and billing status accurately. Never claim a refund "
            "of $100 or more has already been sent.\n\n"
            f"Ticket: {json.dumps(ticket)}\nBilling history: {json.dumps(invoices)}"
        )
        response = llm.invoke(prompt)
        return str(response.content).strip()

    if requested >= AUTO_APPROVE_LIMIT_USD and invoice_summary:
        return (
            f"Hi {customer},\n\n"
            f"Thank you for reaching out from {company}. I reviewed invoice {invoice_id} "
            f"(${invoice_summary['amount_usd']:.2f}, {invoice_summary['plan']}) and confirmed "
            f"the ${requested:.2f} billing discrepancy.\n\n"
            f"Because refunds of $100 or more require representative approval, I have queued "
            f"the ${requested:.2f} refund request for sign-off and will confirm as soon as it is approved.\n\n"
            f"Best regards,\nHavendesk Support"
        )
    if requested > 0 and invoice_summary:
        return (
            f"Hi {customer},\n\n"
            f"Thank you for contacting Havendesk on behalf of {company}. I checked invoice "
            f"{invoice_id} (${invoice_summary['amount_usd']:.2f}) and verified the ${requested:.2f} "
            f"credit request.\n\n"
            f"This amount falls within our under-$100 credit policy, so we can issue the "
            f"${requested:.2f} refund right away once you confirm.\n\n"
            f"Best regards,\nHavendesk Support"
        )
    return (
        f"Hi {customer},\n\n"
        f"Thank you for writing in from {company}. Your account on invoice {invoice_id} "
        f"is in good standing, and PDF receipts are available at any time from the Billing "
        f"section of your Havendesk portal.\n\n"
        f"Let us know if your accounting team needs an additional billing contact added.\n\n"
        f"Best regards,\nHavendesk Support"
    )


# ---------------------------------------------------------------------------
# LangGraph refund state machine with interrupt() for human-in-the-loop JIT
# ---------------------------------------------------------------------------

class RefundState(TypedDict, total=False):
    ticket_id: str
    invoice_id: str
    amount_usd: float
    reason: str
    rep_email: str
    user_access_token: str | None
    use_push: bool
    billing_token: str
    jit_task_id: str
    jit_request_id: str
    authorization_detail: dict[str, Any]
    decision: dict[str, Any]
    refund_result: dict[str, Any] | None
    explanation: str
    status: str  # "completed" | "refused" | "awaiting_approval"


class HavenRuntime:
    """Holds live LangGraph checkpointer and active JIT contexts across HTTP turns."""

    def __init__(self) -> None:
        self.checkpointer = InMemorySaver()
        self.active_jits: dict[str, JITContext] = {}
        self.active_traces: dict[str, FlowTracer] = {}
        self.aauth = load_aauth_client()
        self.otel = init_tracing()

    def _build_refund_graph(self, agent: LumoAuthAgent, tracer: FlowTracer):
        """Compile a LangGraph StateGraph that handles ask -> auto-approve vs HITL interrupt -> execute/cancel."""

        def ask_policy(state: RefundState) -> RefundState:
            # 1. Ask LumoAuth central policy engine before calling Billing MCP.
            answer = agent.ask(
                "billing:refund",
                {
                    "ticket_id": state["ticket_id"],
                    "invoice_id": state["invoice_id"],
                    "amount_usd": state["amount_usd"],
                },
            )
            allowed = bool(answer.get("allowed"))
            tracer.record(
                "ask-refund",
                "Ask LumoAuth whether Haven may issue this refund",
                state="done" if allowed else "failed",
                method="POST",
                url=f"/orgs/{agent.org_id}/api/v1/agents/ask",
                status=200 if allowed else 403,
                note=(
                    f"Ask API allowed billing:refund for {state['invoice_id']} (${state['amount_usd']:.2f})."
                    if allowed
                    else None
                ),
                error=None if allowed else f"Refused by LumoAuth Ask API: {answer.get('reason', 'not allowed')}",
                docs_path="agents/ask-api",
            )
            if not allowed:
                return {
                    "status": "refused",
                    "explanation": (
                        f"Haven did not issue the ${state['amount_usd']:.2f} refund on "
                        f"{state['invoice_id']} because LumoAuth refused the action: "
                        f"{answer.get('reason', 'agent lacks capability or is suspended')}."
                    ),
                }
            return {}

        def route_after_ask(state: RefundState) -> str:
            return "cancel" if state.get("status") == "refused" else "check_mcp_and_jit"

        def check_mcp_and_jit(state: RefundState) -> RefundState:
            trace_id, trace_headers = current_traceparent_headers()
            billing_token = state["billing_token"]

            # Sign the refund envelope with Haven's Ed25519 AAuth key (RFC 9421).
            body_bytes = json.dumps(
                {
                    "invoice_id": state["invoice_id"],
                    "amount_usd": state["amount_usd"],
                    "reason": state["reason"],
                },
                separators=(",", ":"),
            ).encode()
            aauth_headers = sign_aauth_envelope(
                self.aauth, "POST", BILLING_MCP_URL, body_bytes, bearer_token=billing_token
            )
            if aauth_headers:
                covered = aauth_headers.get("Signature-Input", "").split(";")[0]
                tracer.record(
                    "aauth-sign-refund",
                    "Sign refund request with Haven's Ed25519 AAuth key",
                    method="POST",
                    url=BILLING_MCP_URL,
                    note=f"RFC 9421 HTTP Message Signature attached ({covered}).",
                    docs_path="agents/aauth-quickstart",
                )

            # Attempt the MCP call without a JIT token first so Billing MCP returns
            # the exact RFC 9396 authorization_details_hint required for this amount.
            result, hint = asyncio.run(
                call_mcp_tool(
                    BILLING_MCP_URL,
                    billing_token,
                    "issue_refund",
                    {
                        "invoice_id": state["invoice_id"],
                        "amount_usd": state["amount_usd"],
                        "reason": state["reason"],
                    },
                    extra_headers={**trace_headers, **aauth_headers},
                )
            )
            if result is not None:
                return {
                    "status": "completed",
                    "refund_result": result,
                    "explanation": f"Issued ${state['amount_usd']:.2f} refund on {state['invoice_id']}.",
                }

            required_detail = hint or {
                "type": "billing_refund",
                "actions": ["write"] if state["amount_usd"] < AUTO_APPROVE_LIMIT_USD else ["transfer"],
                "identifier": state["invoice_id"],
            }
            tracer.record(
                "mcp-jit-challenge",
                "Billing server requires a just-in-time permission",
                method="POST",
                url=BILLING_MCP_URL,
                status=403,
                note=(
                    f"Billing MCP answered insufficient_authorization_details: "
                    f"{json.dumps(required_detail)} (trace {trace_id or 'none'})."
                ),
                docs_path="agents/jit",
            )

            # Open an ephemeral JIT task scoped to this single refund run.
            jit = JITContext(agent, delegated_token=billing_token if state.get("user_access_token") else None)
            task_id = jit.create_task(
                name=f"Refund ${state['amount_usd']:.2f} on {state['invoice_id']} ({state['ticket_id']})",
                task_type="support_refund",
                on_behalf_of=state.get("rep_email") or None,
            )
            tracer.record(
                "jit-task-created",
                "Create ephemeral JIT task for this refund",
                method="POST",
                url=f"/orgs/{agent.org_id}/api/v1/jit/task",
                status=201,
                note=f"Task {task_id} isolates this refund's permission and revokes it on completion.",
                docs_path="agents/jit",
            )

            # Submit the RFC 9396 JIT permission request without blocking inside the node.
            req = jit.request_permission(
                required_detail,
                justification=(
                    f"Ticket {state['ticket_id']}: refund ${state['amount_usd']:.2f} on "
                    f"{state['invoice_id']} — {state['reason']}"
                ),
                wait_for_approval=False,
            )
            request_id = req["request_id"]
            req_status = req["status"]
            risk_level = req.get("risk_level", "unknown")
            self.active_jits[request_id] = jit

            if req_status == "approved":
                tracer.record(
                    "jit-auto-approved",
                    "Auto-approve rule approved refund under $100",
                    method="POST",
                    url=f"/orgs/{agent.org_id}/api/v1/jit/request",
                    status=200,
                    note=(
                        f"Request {request_id} was approved immediately (risk {risk_level}). "
                        "LumoAuth's audit log records the matching auto-approve rule."
                    ),
                    docs_path="agents/jit",
                )
                return {
                    "jit_task_id": task_id,
                    "jit_request_id": request_id,
                    "authorization_detail": required_detail,
                    "decision": {"status": "approved", "request_id": request_id, "mode": "auto_approve_rule"},
                }

            tracer.record(
                "jit-pending-human",
                "Wait for representative approval (dashboard inbox + phone push)",
                state="active",
                method="POST",
                url=f"/orgs/{agent.org_id}/api/v1/jit/request",
                status=202,
                note=(
                    f"Request {request_id} (risk {risk_level}) is pending human decision for "
                    f"${state['amount_usd']:.2f} on {state['invoice_id']}."
                ),
                docs_path="agents/jit",
            )

            # Pause the LangGraph graph here and checkpoint state. When the representative
            # clicks Approve or Deny in the dashboard inbox (or taps their phone), the
            # caller resumes this thread with Command(resume=decision).
            decision = interrupt(
                {
                    "request_id": request_id,
                    "task_id": task_id,
                    "detail": required_detail,
                    "invoice_id": state["invoice_id"],
                    "amount_usd": state["amount_usd"],
                    "reason": state["reason"],
                    "rep_email": state.get("rep_email", ""),
                }
            )
            return {
                "jit_task_id": task_id,
                "jit_request_id": request_id,
                "authorization_detail": required_detail,
                "decision": decision,
            }

        def route_after_approval(state: RefundState) -> str:
            if state.get("status") == "completed":
                return END
            decision = state.get("decision") or {}
            return "execute_refund" if decision.get("status") == "approved" else "cancel"

        def execute_refund(state: RefundState) -> RefundState:
            request_id = state["jit_request_id"]
            jit = self.active_jits.get(request_id)
            if jit is None:
                jit = JITContext(
                    agent,
                    delegated_token=state["billing_token"] if state.get("user_access_token") else None,
                )
                jit.task_id = state.get("jit_task_id")

            try:
                jit_token = jit.get_token(request_id)
                tracer.record(
                    "jit-token-issued",
                    "Collect single-invoice JIT token",
                    method="POST",
                    url=f"/orgs/{agent.org_id}/api/v1/jit/request/{request_id}/token",
                    status=200,
                    note=f"Token carries authorization_details bound strictly to {state['invoice_id']}.",
                    token=jit_token,
                    docs_path="agents/jit",
                )

                _, trace_headers = current_traceparent_headers()
                result, hint = asyncio.run(
                    call_mcp_tool(
                        BILLING_MCP_URL,
                        state["billing_token"],
                        "issue_refund",
                        {
                            "invoice_id": state["invoice_id"],
                            "amount_usd": state["amount_usd"],
                            "reason": state["reason"],
                        },
                        jit_token=jit_token,
                        extra_headers=trace_headers,
                    )
                )
                if hint is not None or result is None:
                    raise RuntimeError(f"Billing MCP rejected JIT token: required {json.dumps(hint)}")

                tracer.record(
                    "mcp-refund-executed",
                    f"Call issue_refund on Billing MCP for {state['invoice_id']}",
                    method="POST",
                    url=BILLING_MCP_URL,
                    status=200,
                    note=(
                        f"Billing MCP verified both the delegated token and X-LumoAuth-Jit-Token "
                        f"and recorded refund {result['refund']['refund_id']}."
                    ),
                    docs_path="mcp/server-implementation",
                )
                return {
                    "status": "completed",
                    "refund_result": result,
                    "explanation": (
                        f"Refund of ${state['amount_usd']:.2f} on invoice {state['invoice_id']} "
                        f"completed ({result['refund']['approval_mode']}). "
                        f"Reference: {result['refund']['refund_id']}."
                    ),
                }
            finally:
                jit.complete_task()
                self.active_jits.pop(request_id, None)
                tracer.record(
                    "jit-task-completed",
                    "Complete JIT task and revoke single-use token",
                    method="POST",
                    url=f"/orgs/{agent.org_id}/api/v1/jit/task/{state.get('jit_task_id', '')}/complete",
                    status=200,
                    note="LumoAuth immediately revoked the refund JIT token when the task closed.",
                    docs_path="agents/jit",
                )

        def cancel(state: RefundState) -> RefundState:
            request_id = state.get("jit_request_id")
            if request_id and request_id in self.active_jits:
                self.active_jits.pop(request_id).complete_task()
            decision = state.get("decision") or {}
            outcome = decision.get("status", "denied")
            explanation = state.get("explanation") or (
                f"I did not issue the ${state['amount_usd']:.2f} refund for invoice "
                f"{state['invoice_id']} because the approval request was {outcome}. "
                "I will not retry automatically; please let me know if you want to send a "
                "revised explanation to the customer."
            )
            tracer.record(
                "refund-cancelled",
                f"Refund stopped ({outcome})",
                state="failed",
                note=explanation,
                docs_path="agents/jit",
            )
            return {
                "status": "refused",
                "refund_result": None,
                "explanation": explanation,
            }

        builder = StateGraph(RefundState)
        builder.add_node("ask_policy", ask_policy)
        builder.add_node("check_mcp_and_jit", check_mcp_and_jit)
        builder.add_node("execute_refund", execute_refund)
        builder.add_node("cancel", cancel)
        builder.add_edge(START, "ask_policy")
        builder.add_conditional_edges("ask_policy", route_after_ask, ["check_mcp_and_jit", "cancel"])
        builder.add_conditional_edges(
            "check_mcp_and_jit", route_after_approval, ["execute_refund", "cancel", END]
        )
        builder.add_edge("execute_refund", END)
        builder.add_edge("cancel", END)
        return builder.compile(checkpointer=self.checkpointer)

    def run_triage(
        self,
        ticket_id: str,
        *,
        user_access_token: str | None = None,
        session_id: str = "rep-session",
        echo_cli: bool = False,
    ) -> dict[str, Any]:
        """Read a ticket and billing history as a delegated agent, then draft a reply."""
        tracer = FlowTracer(echo_cli=echo_cli)
        with self.otel.start_as_current_span(f"haven.triage.{ticket_id}"):
            trace_id, trace_headers = current_traceparent_headers()
            tracer.trace_id = trace_id

            agent = build_agent()
            tracer.record(
                "agent-auth",
                "Authenticate Haven with LumoAuth",
                method="POST",
                url=f"/orgs/{agent.org_id}/api/v1/oauth/token",
                status=200,
                note=f"Haven ({agent.client_id}) authenticated. Active trace ID: {trace_id}.",
                docs_path="agents/tracing",
            )

            ticketing_token = exchange_for_mcp(
                agent,
                TICKETING_MCP_URL,
                ["tickets:read", "tickets:write"],
                user_access_token=user_access_token,
                session_id=session_id,
                tracer=tracer,
                step_id="exchange-ticketing",
            )
            ticket_resp, _ = asyncio.run(
                call_mcp_tool(
                    TICKETING_MCP_URL,
                    ticketing_token,
                    "get_ticket",
                    {"ticket_id": ticket_id},
                    extra_headers=trace_headers,
                )
            )
            ticket = ticket_resp["ticket"]
            tracer.record(
                "mcp-get-ticket",
                f"Call get_ticket({ticket_id}) on Ticketing MCP",
                method="POST",
                url=TICKETING_MCP_URL,
                status=200,
                note=(
                    f"Ticketing MCP verified token + per-tool policy for {ticket_resp['caller']['label']}."
                ),
                docs_path="mcp/server-implementation",
            )

            billing_token = exchange_for_mcp(
                agent,
                BILLING_MCP_URL,
                ["billing:read"],
                user_access_token=user_access_token,
                session_id=session_id,
                tracer=tracer,
                step_id="exchange-billing",
            )
            billing_resp, _ = asyncio.run(
                call_mcp_tool(
                    BILLING_MCP_URL,
                    billing_token,
                    "get_billing_history",
                    {"customer_email": ticket["customer_email"]},
                    extra_headers=trace_headers,
                )
            )
            invoices = billing_resp["invoices"]
            tracer.record(
                "mcp-get-billing",
                f"Call get_billing_history({ticket['customer_email']}) on Billing MCP",
                method="POST",
                url=BILLING_MCP_URL,
                status=200,
                note=f"Found {len(invoices)} invoice(s) for {ticket['customer_company']}.",
                docs_path="mcp/server-implementation",
            )

            ask_draft = agent.ask("tickets:write", {"ticket_id": ticket_id, "action": "draft_reply"})
            if not ask_draft.get("allowed"):
                tracer.record(
                    "ask-draft",
                    "Ask LumoAuth before drafting a reply",
                    state="failed",
                    method="POST",
                    url=f"/orgs/{agent.org_id}/api/v1/agents/ask",
                    status=403,
                    error=f"Refused: {ask_draft.get('reason', 'not allowed')}",
                    docs_path="agents/ask-api",
                )
                return {
                    "trace_id": trace_id,
                    "ticket": ticket,
                    "invoices": invoices,
                    "draft": None,
                    "error": ask_draft.get("reason", "Not allowed"),
                    "steps": tracer.to_ui_list(),
                }

            draft_body = draft_reply_text(ticket, invoices)
            draft_resp, _ = asyncio.run(
                call_mcp_tool(
                    TICKETING_MCP_URL,
                    ticketing_token,
                    "draft_reply",
                    {"ticket_id": ticket_id, "body": draft_body},
                    extra_headers=trace_headers,
                )
            )
            tracer.record(
                "mcp-draft-reply",
                f"Call draft_reply({ticket_id}) on Ticketing MCP",
                method="POST",
                url=TICKETING_MCP_URL,
                status=200,
                note="Saved copilot draft attributed to both Haven and the signed-in representative.",
                docs_path="agents/delegation",
            )
            return {
                "trace_id": trace_id,
                "ticket": ticket,
                "invoices": invoices,
                "draft": draft_resp["draft"],
                "steps": tracer.to_ui_list(),
            }

    def post_reply(
        self,
        ticket_id: str,
        body: str,
        *,
        user_access_token: str | None = None,
        session_id: str = "rep-session",
    ) -> dict[str, Any]:
        """Publish an accepted reply on Ticketing MCP using the representative's delegation."""
        tracer = FlowTracer()
        with self.otel.start_as_current_span(f"haven.post_reply.{ticket_id}"):
            trace_id, trace_headers = current_traceparent_headers()
            tracer.trace_id = trace_id
            agent = build_agent()
            ticketing_token = exchange_for_mcp(
                agent,
                TICKETING_MCP_URL,
                ["tickets:write"],
                user_access_token=user_access_token,
                session_id=session_id,
                tracer=tracer,
                step_id="exchange-post-reply",
            )
            resp, _ = asyncio.run(
                call_mcp_tool(
                    TICKETING_MCP_URL,
                    ticketing_token,
                    "post_reply",
                    {"ticket_id": ticket_id, "body": body},
                    extra_headers=trace_headers,
                )
            )
            tracer.record(
                "mcp-post-reply",
                f"Post accepted reply on {ticket_id}",
                method="POST",
                url=TICKETING_MCP_URL,
                status=200,
                note=f"Published reply with actor attribution: {resp['message']['author']}.",
                docs_path="agents/delegation",
            )
            return {"trace_id": trace_id, "result": resp, "steps": tracer.to_ui_list()}

    def start_refund(
        self,
        ticket_id: str,
        invoice_id: str,
        amount_usd: float,
        reason: str,
        *,
        rep_email: str = "",
        user_access_token: str | None = None,
        session_id: str = "rep-session",
        use_push: bool = False,
        wait_for_human: bool = False,
        echo_cli: bool = False,
    ) -> dict[str, Any]:
        """Start the LangGraph refund graph; auto-approves < $100 or pauses for approval >= $100."""
        tracer = FlowTracer(echo_cli=echo_cli)
        thread_id = f"refund-{invoice_id}-{uuid.uuid4().hex[:8]}"
        self.active_traces[thread_id] = tracer

        with self.otel.start_as_current_span(f"haven.refund.{invoice_id}"):
            trace_id, _ = current_traceparent_headers()
            tracer.trace_id = trace_id
            agent = build_agent()
            billing_token = exchange_for_mcp(
                agent,
                BILLING_MCP_URL,
                ["billing:read", "billing:refund"],
                user_access_token=user_access_token,
                session_id=session_id,
                tracer=tracer,
                step_id="exchange-billing-refund",
            )
            graph = self._build_refund_graph(agent, tracer)
            config = {"configurable": {"thread_id": thread_id}}
            initial: RefundState = {
                "ticket_id": ticket_id,
                "invoice_id": invoice_id,
                "amount_usd": float(amount_usd),
                "reason": reason,
                "rep_email": rep_email or os.environ.get("APPROVER_EMAIL", ""),
                "user_access_token": user_access_token,
                "use_push": use_push,
                "billing_token": billing_token,
            }
            output = graph.invoke(initial, config)

            if output.get("__interrupt__"):
                pending = output["__interrupt__"][0].value
                push_status: str | None = None

                # Optional phone push approval when requested and an approver email is known.
                approver = pending.get("rep_email") or os.environ.get("APPROVER_EMAIL", "")
                if use_push and approver:
                    try:
                        push = require_approval(
                            agent,
                            task_id=pending["task_id"],
                            reason=f"Refund ${amount_usd:.2f} on {invoice_id} ({ticket_id})",
                            impact="high",
                            on_behalf_of=approver,
                            meta={
                                "ticket": ticket_id,
                                "invoice": invoice_id,
                                "amount_usd": f"${amount_usd:.2f}",
                            },
                            timeout_s=90,
                        )
                        push_status = push.status
                        tracer.record(
                            "push-approval",
                            f"Push approval prompt sent to {approver}'s phone",
                            state="done" if push.status == "approved" else "failed",
                            method="POST",
                            url=f"/orgs/{agent.org_id}/api/v1/agents/me/approvals",
                            status=200,
                            note=f"Phone push decision: {push.status}.",
                            docs_path="agents/push-approval",
                        )
                    except LumoAuthApprovalNotDeliveredError as exc:
                        push_status = f"not_delivered ({exc.reason})"
                        tracer.record(
                            "push-approval",
                            "Phone push not delivered; approval stays in dashboard inbox",
                            method="POST",
                            url=f"/orgs/{agent.org_id}/api/v1/agents/me/approvals",
                            status=200,
                            note=(
                                f"No enrolled phone for {approver} ({exc.reason}). "
                                "The request remains open in the Havendesk approvals inbox."
                            ),
                            docs_path="agents/push-approval",
                        )

                if wait_for_human:
                    jit = self.active_jits.get(pending["request_id"])
                    if jit is not None:
                        deadline = time.time() + 300
                        final_status = "pending"
                        while time.time() < deadline:
                            status_resp = agent.jit.get_status(pending["request_id"])
                            final_status = status_resp.get("status", "pending")
                            if final_status != "pending":
                                break
                            time.sleep(3)
                        return self.resume_refund(
                            thread_id,
                            request_id=pending["request_id"],
                            decision_status=final_status,
                        )

                return {
                    "status": "awaiting_approval",
                    "thread_id": thread_id,
                    "request_id": pending["request_id"],
                    "task_id": pending["task_id"],
                    "trace_id": trace_id,
                    "push_status": push_status,
                    "explanation": (
                        f"Refund of ${amount_usd:.2f} on {invoice_id} requires representative "
                        "approval. Approve or deny it in the Approvals inbox."
                    ),
                    "steps": tracer.to_ui_list(),
                }

            self.active_traces.pop(thread_id, None)
            return {
                "status": output.get("status", "completed"),
                "thread_id": thread_id,
                "trace_id": trace_id,
                "refund_result": output.get("refund_result"),
                "explanation": output.get("explanation", ""),
                "steps": tracer.to_ui_list(),
            }

    def resume_refund(
        self,
        thread_id: str,
        *,
        request_id: str,
        decision_status: str,
    ) -> dict[str, Any]:
        """Resume a paused LangGraph refund thread after a representative approves or denies."""
        tracer = self.active_traces.pop(thread_id, FlowTracer())
        with self.otel.start_as_current_span(f"haven.refund.resume.{request_id}"):
            trace_id, _ = current_traceparent_headers()
            agent = build_agent()
            graph = self._build_refund_graph(agent, tracer)
            config = {"configurable": {"thread_id": thread_id}}
            output = graph.invoke(
                Command(resume={"status": decision_status, "request_id": request_id}),
                config,
            )
            return {
                "status": output.get("status", "refused"),
                "thread_id": thread_id,
                "request_id": request_id,
                "trace_id": trace_id or tracer.trace_id,
                "refund_result": output.get("refund_result"),
                "explanation": output.get("explanation", ""),
                "steps": tracer.to_ui_list(),
            }


def main() -> None:
    parser = argparse.ArgumentParser(description="Run Haven copilot from the command line.")
    parser.add_argument("--ticket", default="HD-1042", help="Ticket ID to inspect (default: HD-1042)")
    parser.add_argument("--refund", type=float, default=None, help="Optional refund amount in USD")
    parser.add_argument("--invoice", default=None, help="Invoice ID (defaults to the ticket's invoice)")
    parser.add_argument("--reason", default="Customer billing adjustment", help="Refund justification")
    parser.add_argument("--wait", action="store_true", help="Wait for human approval on $100+ refunds")
    parser.add_argument("--push", action="store_true", help="Also send a phone push approval prompt")
    args = parser.parse_args()

    runtime = HavenRuntime()
    user_token = os.environ.get("USER_ACCESS_TOKEN") or None

    try:
        triage = runtime.run_triage(args.ticket, user_access_token=user_token, echo_cli=True)
        print(json.dumps({"triage_ticket": triage["ticket"]["id"], "trace_id": triage["trace_id"]}, indent=2))
        if args.refund is not None:
            invoice_id = args.invoice or triage["ticket"]["invoice_id"]
            refund = runtime.start_refund(
                args.ticket,
                invoice_id,
                args.refund,
                args.reason,
                user_access_token=user_token,
                use_push=args.push,
                wait_for_human=args.wait,
                echo_cli=True,
            )
            print(
                json.dumps(
                    {
                        "status": refund["status"],
                        "explanation": refund["explanation"],
                        "request_id": refund.get("request_id"),
                        "trace_id": refund.get("trace_id"),
                    },
                    indent=2,
                )
            )
    except LumoAuthApiError as exc:
        raise SystemExit(f"LumoAuth API error ({exc.status_code}): {exc}") from exc


if __name__ == "__main__":
    main()
