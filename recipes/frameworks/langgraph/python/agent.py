"""A LangGraph agent whose tools ask LumoAuth before they run.

The agent may read invoices. It may not delete one, and LumoAuth tells the
model why. To pay an invoice it needs a person: the graph stops with
interrupt(), LumoAuth asks a person, and the graph continues with the answer.

    cd frameworks/langgraph/python
    python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
    .venv/bin/python agent.py
"""
import json
import os

from langchain_core.tools import tool
from langchain_openai import ChatOpenAI
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.graph import START, MessagesState, StateGraph
from langgraph.prebuilt import ToolNode, tools_condition
from langgraph.types import Command, interrupt
from lumoauth import JITContext, LumoAuthAgent

# The agent signs in as itself, with the client credentials grant.
# Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
lumo = LumoAuthAgent()
lumo.authenticate()
jit = JITContext(lumo)

INVOICES = {"INV-7741": {"vendor": "Northwind Labs", "amount_usd": 4500}}


def refusal(tool_name: str, action: str, **context) -> str | None:
    """Asks LumoAuth whether the agent may do the action. Returns the reason of a refusal."""
    answer = lumo.ask(action, context)
    print(f"{tool_name}: {action} {'allowed' if answer['allowed'] else 'refused'}")
    return None if answer["allowed"] else answer["reason"]


@tool
def list_invoices() -> str:
    """List the open invoices."""
    if reason := refusal("list_invoices", "invoices:read"):
        return f"Refused by LumoAuth: {reason}"
    return json.dumps(INVOICES)


@tool
def delete_invoice(invoice_id: str) -> str:
    """Delete an invoice."""
    if reason := refusal("delete_invoice", "invoices:delete", invoice=invoice_id):
        # The model reads the reason and can tell the person.
        return f"Refused by LumoAuth: {reason}"
    return f"Deleted {invoice_id}"


@tool
def pay_invoice(invoice_id: str, amount_usd: int) -> str:
    """Pay an invoice."""
    if refusal("pay_invoice", "invoices:pay", invoice=invoice_id, amount_usd=amount_usd):
        # The agent may not pay by itself. The graph stops here and saves its
        # state. It continues with the answer of a person (see below). Then
        # LangGraph runs this tool again from the top, so it asks once more.
        answer = interrupt({
            "detail": {"type": "invoices", "actions": ["pay"], "identifier": invoice_id},
            "justification": f"Pay {invoice_id}: {amount_usd} USD to {INVOICES[invoice_id]['vendor']}.",
        })
        if answer["status"] != "approved":
            return f"Not paid: the request was {answer['status']}."
        # The token allows exactly this payment. Send it to your payment API.
        token = jit.get_token(answer["request_id"])
    return f"Paid {invoice_id}: {amount_usd} USD"


tools = [list_invoices, delete_invoice, pay_invoice]
model = ChatOpenAI(model=os.environ.get("OPENAI_MODEL", "gpt-5-mini")).bind_tools(tools)


def plan(state: MessagesState):
    return {"messages": [model.invoke(state["messages"])]}


builder = StateGraph(MessagesState)
builder.add_node("plan", plan)
builder.add_node("tools", ToolNode(tools))
builder.add_edge(START, "plan")
builder.add_conditional_edges("plan", tools_condition)
builder.add_edge("tools", "plan")
# A checkpointer keeps the state of a stopped graph until it continues.
graph = builder.compile(checkpointer=InMemorySaver())


if __name__ == "__main__":
    # A task frames the permissions that a person grants during the run.
    jit.create_task(name="Pay the invoices of Northwind Labs", task_type="finance")
    config = {"configurable": {"thread_id": "payables-run-1"}}
    run = {"messages": [("user", "List the open invoices, pay INV-7741, then delete it.")]}
    try:
        while True:
            result = graph.invoke(run, config)
            if not result.get("__interrupt__"):
                break
            # The graph stopped for a person. LumoAuth sends the request to the
            # approvers of the agent and waits for the decision (5 minutes at most).
            request = result["__interrupt__"][0].value
            print(f"waiting for a person: {request['justification']}")
            decision = jit.request_permission(request["detail"], justification=request["justification"])
            print(f"decision: {decision['status']}")
            run = Command(resume=decision)
        print(f"model: {result['messages'][-1].content}")
    finally:
        # The end of the task revokes every token that a person granted in it.
        jit.complete_task()
