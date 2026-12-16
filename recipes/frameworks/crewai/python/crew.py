"""A CrewAI crew in which each member is its own agent in LumoAuth.

The researcher looks up an order with its own identity. It may not cancel
the order, and LumoAuth tells the model why. The refund clerk prepares a
refund with its own identity. The refund tool waits until a person approves
it in LumoAuth.

    cd frameworks/crewai/python
    python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
    .venv/bin/python crew.py
"""
import json
import os

from crewai import LLM, Agent, Crew, Process, Task
from crewai.tools import tool
from lumoauth import JITContext, LumoAuthAgent

# Each member signs in as itself, with its own client ID and secret.
# LUMOAUTH_URL and LUMOAUTH_ORG_ID are read from the environment.
researcher_identity = LumoAuthAgent(
    client_id=os.environ["RESEARCHER_CLIENT_ID"], client_secret=os.environ["RESEARCHER_CLIENT_SECRET"]
)
clerk_identity = LumoAuthAgent(client_id=os.environ["CLERK_CLIENT_ID"], client_secret=os.environ["CLERK_CLIENT_SECRET"])
if not (researcher_identity.authenticate() and clerk_identity.authenticate()):
    raise SystemExit("A member could not sign in. Check the client IDs and the secrets.")
clerk_jit = JITContext(clerk_identity)

ORDERS = {"ORD-3318": {"id": "ORD-3318", "customer": "Northwind Labs", "total_usd": 240, "status": "delivered damaged"}}


def refusal(identity: LumoAuthAgent, tool_name: str, action: str, **context) -> str | None:
    """Asks LumoAuth whether this member may do the action. Returns the reason of a refusal."""
    answer = identity.ask(action, context)
    print(f"{tool_name}: {action} {'allowed' if answer['allowed'] else 'refused'}")
    return None if answer["allowed"] else answer["reason"]


@tool("Look up order")
def look_up_order(order_id: str) -> str:
    """Read one order: the customer, the total and the status."""
    if reason := refusal(researcher_identity, "look_up_order", "orders:read", order=order_id):
        return f"Refused by LumoAuth: {reason}"
    return json.dumps(ORDERS.get(order_id, {}))


@tool("Cancel order")
def cancel_order(order_id: str) -> str:
    """Cancel an order of a customer."""
    if reason := refusal(researcher_identity, "cancel_order", "orders:cancel", order=order_id):
        # The model reads the reason and can tell the person.
        return f"Refused by LumoAuth: {reason}"
    return f"Cancelled {order_id}"


@tool("Issue refund")
def issue_refund(order_id: str, amount_usd: int) -> str:
    """Refund an amount of an order, in US dollars. The tool asks a person by itself when one is needed."""
    if order_id not in ORDERS:
        return f"There is no order {order_id}."
    if refusal(clerk_identity, "issue_refund", "refunds:issue", order=order_id, amount_usd=amount_usd):
        # The clerk may not refund by itself. The tool waits here until a
        # person decides in LumoAuth (5 minutes at most), and the crew waits with it.
        justification = f"Refund {amount_usd} USD of {order_id} to {ORDERS[order_id]['customer']}."
        print(f"waiting for a person: {justification}")
        decision = clerk_jit.request_permission(
            # The identifier holds the amount, so the approval is for this amount only.
            {"type": "refunds", "actions": ["issue"], "identifier": f"{order_id}/usd-{amount_usd}"},
            justification=justification,
        )
        print(f"decision: {decision['status']}")
        if decision["status"] != "approved":
            return f"Not refunded: the request was {decision['status']}."
        # The token names this order and this amount. Send it to your payment API.
        token = clerk_jit.get_token(decision["request_id"])
    print(f"issue_refund: refunded {amount_usd} USD of {order_id}")
    return f"Refunded {amount_usd} USD of {order_id}"


# OPENAI_BASE_URL selects another server with the OpenAI Responses API.
llm = LLM(model=os.environ.get("OPENAI_MODEL", "gpt-6.1-terra"), provider="openai", api="responses")
researcher = Agent(
    role="Order researcher",
    goal="Find the facts of an order.",
    backstory="You look up orders for the support team.",
    tools=[look_up_order, cancel_order],
    llm=llm,
)
clerk = Agent(
    role="Refund clerk",
    goal="Refund customers whose order arrived damaged.",
    backstory="You prepare refunds. A person approves each one.",
    tools=[issue_refund],
    llm=llm,
)
crew = Crew(
    agents=[researcher, clerk],
    tasks=[
        Task(
            description=(
                "Look up order ORD-3318. The customer asks to cancel it: try that once too. "
                "If a tool is refused, do not call it again: say why."
            ),
            expected_output="The facts of the order, and whether it was cancelled.",
            agent=researcher,
        ),
        Task(
            description=(
                "Refund the full total of order ORD-3318, because it arrived damaged. "
                "Call the tool once. If it does not refund, do not call it again: say why."
            ),
            expected_output="One sentence: whether the refund went through, and the amount.",
            agent=clerk,
        ),
    ],
    process=Process.sequential,
)


if __name__ == "__main__":
    # A task frames the permissions that a person grants during the run.
    clerk_jit.create_task(name="Refund damaged order ORD-3318", task_type="support")
    try:
        print(f"crew: {crew.kickoff()}")
    finally:
        # The end of the task revokes every token that a person granted in it.
        clerk_jit.complete_task()
