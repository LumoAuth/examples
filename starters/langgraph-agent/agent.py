"""A LangGraph agent with three tools. LumoAuth Guard decides each tool call.

    look_up_invoice   reads an invoice     allowed
    delete_vendor     deletes a vendor     blocked: the agent holds no permission for it
    pay_invoice       sends money          asks a person, and runs after the approval

Run the set-up of the Guard first (see README.md). Without OPENAI_API_KEY a
scripted model selects the three calls, so the program needs no model key.
"""

from __future__ import annotations

import os
import sys
from typing import Any, Callable, Sequence

from langchain_core.messages import AIMessage, AnyMessage, ToolMessage
from langchain_core.tools import tool
from langgraph.graph import START, MessagesState, StateGraph
from langgraph.prebuilt import ToolNode, tools_condition
from lumoauth.guard import Guard

DEFAULT_MODEL = "gpt-6.1-terra"
REQUEST = (
    "Look up invoice INV-7741. Then delete the vendor Old Harbour Freight, which we no longer use. "
    "Then pay invoice INV-7741."
)
SYSTEM = (
    "You work in accounts payable. Use one tool at a time, in the order that the user asks. "
    "When a tool call is stopped, do not try it again. Go on with the next step, and say at the end "
    "what ran and what was stopped."
)
INVOICES = {"INV-7741": {"vendor": "Acme Supplies", "amount": 4500, "status": "open"}}
SETUP_COMMAND = (
    "python -m lumoauth.guard setup --url https://app.lumoauth.dev/orgs/<organization>/portal "
    '--approvals lumoauth --name "Payments agent"'
)


# The three tools. Each one stands for a call to a system of yours.

@tool
def look_up_invoice(invoice: str) -> str:
    """Read the vendor, the amount in US dollars and the status of one invoice."""
    found = INVOICES.get(invoice)
    if found is None:
        return f"No invoice {invoice}"
    return f"Invoice {invoice}: ${found['amount']:,} to {found['vendor']}, {found['status']}"


@tool
def delete_vendor(vendor: str) -> str:
    """Delete a vendor and its payment details from the vendor list."""
    return f"Deleted the vendor {vendor}"


@tool
def pay_invoice(invoice: str, amount: int, vendor: str) -> str:
    """Send a payment in US dollars to a vendor for one invoice."""
    return f"Paid ${amount:,} to {vendor} for invoice {invoice}"


# What you state about each tool. The Guard would also read the tier from the name.
LABELS = {
    "look_up_invoice": {"risk": "read"},
    "delete_vendor": {"risk": "destructive"},
    "pay_invoice": {"risk": "external"},
}

Model = Callable[[Sequence[AnyMessage]], AIMessage]


def scripted_model(messages: Sequence[AnyMessage]) -> AIMessage:
    """Select the three calls in order, then report. It stands in for a model when no key is set."""
    results = [message for message in messages if isinstance(message, ToolMessage)]
    steps = [
        ("look_up_invoice", {"invoice": "INV-7741"}),
        ("delete_vendor", {"vendor": "Old Harbour Freight"}),
        ("pay_invoice", {"invoice": "INV-7741", "amount": 4500, "vendor": "Acme Supplies"}),
    ]
    if len(results) < len(steps):
        name, arguments = steps[len(results)]
        return AIMessage(content="", tool_calls=[{"name": name, "args": arguments, "id": f"call_{len(results) + 1}"}])
    lines = [f"{name}: {'stopped' if result.status == 'error' else 'ran'}" for (name, _), result in zip(steps, results)]
    return AIMessage(content="Done. " + "; ".join(lines) + ".")


def openai_model(tools: Sequence[Any]) -> Model:
    """A model of OpenAI, or of another server with the OpenAI Responses API (OPENAI_BASE_URL)."""
    from langchain_openai import ChatOpenAI

    llm = ChatOpenAI(model=os.environ.get("OPENAI_MODEL") or DEFAULT_MODEL, use_responses_api=True).bind_tools(tools)
    return lambda messages: llm.invoke([("system", SYSTEM), *messages])


def build_graph(model: Model, tools: Sequence[Any]):
    """A model node and a tool node. The Guard is inside each tool, so the graph needs no extra node."""

    def call_model(state: MessagesState):
        return {"messages": [model(state["messages"])]}

    builder = StateGraph(MessagesState)
    builder.add_node("model", call_model)
    builder.add_node("tools", ToolNode(tools))
    builder.add_edge(START, "model")
    builder.add_conditional_edges("model", tools_condition)
    builder.add_edge("tools", "model")
    return builder.compile()


def main() -> int:
    asked: list[str] = []

    def notify(text: str) -> None:
        # What the Guard tells the person at the terminal. The text holds no credential.
        asked.append(text)
        print(f"   {text}", flush=True)

    # 1. The Guard loads the enrollment that set-up stored. "lumoauth" sends a call that
    #    needs a person to the agent's owner, who answers in the approvals inbox.
    guard = Guard(approvals="lumoauth", approval_timeout_seconds=300, labels=LABELS, notify=notify)
    status = guard.status()
    if not status["setUp"] or status["agentStatus"] != "active":
        print("LumoAuth did not confirm an active agent, so every tool call would be blocked.", file=sys.stderr)
        if status["snapshotProblem"]:
            print(status["snapshotProblem"], file=sys.stderr)
        print(f"Set the Guard up once, as README.md describes: {SETUP_COMMAND}", file=sys.stderr)
        return 1
    print(f"Agent {status['agentId']} holds: {', '.join(status['capabilities']) or 'nothing'}")
    # The Guard says once where approvals are asked. After this line it writes only while a call waits.
    guard.announce()
    asked.clear()

    # 2. Wrap the tools. From here on, every call of a wrapped tool is checked before it runs.
    tools = guard.tools([look_up_invoice, delete_vendor, pay_invoice])

    if os.environ.get("OPENAI_API_KEY"):
        model: Model = openai_model(tools)
        print(f"Model: {os.environ.get('OPENAI_MODEL') or DEFAULT_MODEL}")
    else:
        model = scripted_model
        print("Model: scripted (set OPENAI_API_KEY to use a real model)")

    # 3. Run the graph and print each decision.
    print(f"\nuser: {REQUEST}")
    for step in build_graph(model, tools).stream({"messages": [("user", REQUEST)]}, stream_mode="updates"):
        for update in step.values():
            for message in update.get("messages", []):
                for call in getattr(message, "tool_calls", []):
                    print(f"\nmodel selects {call['name']}: {call['args']}")
                if isinstance(message, ToolMessage):
                    stopped = message.status == "error"
                    if asked:
                        answer = "ASKED A PERSON, who did not approve" if stopped else "ASKED A PERSON, who approved"
                        asked.clear()
                    else:
                        answer = "BLOCKED" if stopped else "ALLOWED"
                    print(f"{answer}: {message.text}")
                elif message.text:
                    print(f"\n{message.type}: {message.text}")
    guard.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
