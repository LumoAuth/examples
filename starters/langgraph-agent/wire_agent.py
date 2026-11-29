"""A LangGraph payments agent that asks a person before it moves money.

The model selects wire_transfer. LumoAuth sends a push prompt to the
approver's phone, and the tool runs only after the person taps Approve.
"""

from __future__ import annotations

import os
import time
from typing import Any

import requests
from langchain_core.messages import ToolMessage
from langchain_core.tools import tool
from langchain_openai import ChatOpenAI
from langgraph.graph import END, START, MessagesState, StateGraph
from langgraph.prebuilt import ToolNode
from lumoauth import (
    LumoAuthAgent,
    LumoAuthApprovalNotDeliveredError,
    require_approval,
)

DEFAULT_APPROVER = "treasurer@northwind-labs.example"
DEFAULT_MODEL = "gpt-4o-mini"
SYSTEM = (
    "You pay invoices with wire_transfer. "
    "If a wire transfer is not sent, do not retry. Explain why it was not sent."
)


@tool
def wire_transfer(vendor: str, amount: int, invoice: str) -> str:
    """Send a wire transfer in US dollars to a vendor to pay an invoice."""
    # Call your payment or bank API here after approval succeeds.
    return f"Wired ${amount:,} to {vendor} for invoice {invoice}"


class State(MessagesState):
    decision: str  # approved | denied | pending | expired | not delivered (...)


def build_graph(agent: LumoAuthAgent, llm: Any, approver: str):
    """Compile a LangGraph graph with a push-approval step before wire_transfer."""

    def plan(state: State):
        return {"messages": [llm.invoke([("system", SYSTEM), *state["messages"]])]}

    def needs_approval(state: State) -> str:
        return "ask_human" if state["messages"][-1].tool_calls else END

    def ask_human(state: State):
        # 2. The model selected wire_transfer. A person approves or denies on their phone.
        args = state["messages"][-1].tool_calls[0]["args"]
        print(f"   asking {approver} to approve on their phone (90 s) ...")
        try:
            result = require_approval(
                agent,
                task_id=f"wire-{args['invoice']}-{time.strftime('%H%M%S')}",
                reason=(
                    f"Wire ${args['amount']:,} to {args['vendor']} "
                    f"for invoice {args['invoice']}"
                ),
                on_behalf_of=approver,
                impact="high",
                meta={"action": "wire-transfer", **args},
                timeout_s=90,
            )
            decision = result.status
        except LumoAuthApprovalNotDeliveredError as error:
            # The approver has no phone with the LumoAuth app enrolled.
            reason = error.reason or "no_enrolled_device"
            decision = f"not delivered ({reason})"
        return {"decision": decision}

    def route(state: State) -> str:
        return "send_wire" if state["decision"] == "approved" else "cancel"

    def cancel(state: State):
        call_id = state["messages"][-1].tool_calls[0]["id"]
        return {
            "messages": [
                ToolMessage(f"Not sent: {state['decision']}", tool_call_id=call_id)
            ]
        }

    builder = StateGraph(State)
    builder.add_node("plan", plan)
    builder.add_node("ask_human", ask_human)
    builder.add_node("send_wire", ToolNode([wire_transfer]))  # 3. runs only after approval
    builder.add_node("cancel", cancel)
    builder.add_edge(START, "plan")
    builder.add_conditional_edges("plan", needs_approval, ["ask_human", END])
    builder.add_conditional_edges("ask_human", route, ["send_wire", "cancel"])
    builder.add_edge("send_wire", "plan")
    builder.add_edge("cancel", "plan")
    return builder.compile()


def main() -> None:
    approver = os.environ.get("APPROVER_EMAIL") or DEFAULT_APPROVER
    model_name = os.environ.get("OPENAI_MODEL") or DEFAULT_MODEL

    # 1. The agent signs in as itself (client credentials from the environment).
    agent = LumoAuthAgent()
    if not agent.authenticate():
        raise SystemExit(
            "The agent could not authenticate. Check LUMOAUTH_URL, LUMOAUTH_ORG_ID, "
            "AGENT_CLIENT_ID, and AGENT_CLIENT_SECRET."
        )

    llm = ChatOpenAI(model=model_name).bind_tools(
        [wire_transfer], parallel_tool_calls=False
    )
    graph = build_graph(agent, llm, approver)

    request = "Pay Acme Supplies invoice INV-7741 for $4,500."
    try:
        for step in graph.stream(
            {"messages": [("user", request)]}, stream_mode="updates"
        ):
            for node, update in step.items():
                print(f"\n[{node}]")
                for msg in update.get("messages", []):
                    msg.pretty_print()
                if "decision" in update:
                    print(f"approval status: {update['decision']}")
    except requests.HTTPError as error:
        if error.response is not None:
            print(error.response.status_code, error.response.text)
        raise


if __name__ == "__main__":
    main()
