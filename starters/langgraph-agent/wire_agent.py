"""A LangGraph payments agent that asks a person before it moves money.

The model selects wire_transfer. LumoAuth shows the wire in the approvals
inbox of the portal, and the tool runs only after a person approves it there.
"""

from __future__ import annotations

import os
from typing import Annotated, Any

from langchain_core.messages import ToolMessage
from langchain_core.tools import InjectedToolArg, tool
from langchain_openai import ChatOpenAI
from langgraph.graph import END, START, MessagesState, StateGraph
from lumoauth import JITContext, LumoAuthAgent

DEFAULT_MODEL = "gpt-6.1-terra"
SYSTEM = (
    "You pay invoices with wire_transfer. The tool asks a person for approval by itself. "
    "If a wire transfer is not sent, do not retry. Explain why it was not sent."
)


@tool
def wire_transfer(
    vendor: str, amount: int, invoice: str, token: Annotated[str, InjectedToolArg]
) -> str:
    """Send a wire transfer in US dollars to a vendor to pay an invoice."""
    # The model never sees `token`. It names the approved wire, and it is valid for
    # 5 minutes. Call your payment or bank API here, with the token as the bearer token.
    print(f"   wire sent: ${amount:,} to {vendor} for invoice {invoice}")
    return f"Wired ${amount:,} to {vendor} for invoice {invoice}"


class State(MessagesState):
    decision: str  # approved | denied | expired | pending (nobody answered)
    request_id: str


def build_graph(jit: JITContext, llm: Any):
    """Compile a LangGraph graph with an approval step before wire_transfer."""

    def plan(state: State):
        message = llm.invoke([("system", SYSTEM), *state["messages"]])
        # One wire at a time: each wire gets its own approval.
        message.tool_calls = message.tool_calls[:1]
        return {"messages": [message]}

    def needs_approval(state: State) -> str:
        return "ask_human" if state["messages"][-1].tool_calls else END

    def ask_human(state: State):
        # 2. The model selected wire_transfer. A person approves or denies it.
        args = state["messages"][-1].tool_calls[0]["args"]
        wire = f"${args['amount']:,} to {args['vendor']} for invoice {args['invoice']}"
        print(f"   waiting for a person (5 minutes at most): {wire}")
        result = jit.request_permission(
            {
                # LumoAuth never approves the type "payment" without a person.
                "type": "payment",
                "actions": ["initiate"],
                # The approval is for this invoice, amount and vendor only.
                "identifier": f"{args['invoice']}/usd-{args['amount']}/{args['vendor']}",
            },
            justification=f"Wire {wire}",
        )
        return {"decision": result["status"], "request_id": result["request_id"]}

    def route(state: State) -> str:
        return "send_wire" if state["decision"] == "approved" else "cancel"

    def send_wire(state: State):
        # 3. Runs only after approval, with the arguments that the person approved.
        call = state["messages"][-1].tool_calls[0]
        token = jit.get_token(state["request_id"])
        return {"messages": [wire_transfer.invoke({**call, "args": {**call["args"], "token": token}})]}

    def cancel(state: State):
        call_id = state["messages"][-1].tool_calls[0]["id"]
        return {
            "messages": [
                ToolMessage(f"Not sent: the approval is {state['decision']}.", tool_call_id=call_id)
            ]
        }

    builder = StateGraph(State)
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


def main() -> None:
    # 1. The agent signs in as itself (client credentials from the environment).
    agent = LumoAuthAgent()
    if not agent.authenticate():
        raise SystemExit(
            "The agent could not authenticate. Check LUMOAUTH_URL, LUMOAUTH_ORG_ID, "
            "AGENT_CLIENT_ID, and AGENT_CLIENT_SECRET."
        )

    # OPENAI_BASE_URL selects another server with the OpenAI Responses API.
    model_name = os.environ.get("OPENAI_MODEL") or DEFAULT_MODEL
    llm = ChatOpenAI(model=model_name, use_responses_api=True).bind_tools([wire_transfer])

    request = "Pay Acme Supplies invoice INV-7741 for $4,500."
    # The end of the task revokes every token that a person approved in it.
    with JITContext(agent) as jit:
        jit.create_task(name="Pay Acme Supplies", task_type="finance")
        for step in build_graph(jit, llm).stream(
            {"messages": [("user", request)]}, stream_mode="updates"
        ):
            for node, update in step.items():
                print(f"\n[{node}]")
                for msg in update.get("messages", []):
                    for call in getattr(msg, "tool_calls", []):
                        print(f"model selects {call['name']}: {call['args']}")
                    if msg.text:
                        print(f"{msg.type}: {msg.text}")
                if "decision" in update:
                    print(f"approval status: {update['decision']}")


if __name__ == "__main__":
    main()
