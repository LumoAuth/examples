"""An OpenAI Agents SDK agent whose tools ask LumoAuth before they run.

The agent may read subscriptions. It may not cancel one, and LumoAuth tells
the model why. To extend a trial it needs a person: LumoAuth decides that the
tool needs approval, the run stops with an interruption, a person decides in
LumoAuth, and the run continues with the decision.

    cd frameworks/openai-agents/python
    python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
    .venv/bin/python agent.py
"""
import asyncio
import json
import os

from agents import Agent, Runner, function_tool, set_tracing_disabled
from agents.tool_context import ToolContext
from lumoauth import JITContext, LumoAuthAgent

# The agent signs in as itself, with the client credentials grant.
# Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
lumo = LumoAuthAgent()
if not lumo.authenticate():
    raise SystemExit("The agent could not sign in. Check its client ID and its secret.")
jit = JITContext(lumo)

SUBSCRIPTIONS = {
    "SUB-5150": {"id": "SUB-5150", "customer": "Northwind Labs", "plan": "Team", "trial_ends": "2027-03-01"}
}
# The token for each call that may run, by the ID of the call.
tokens: dict[str, str] = {}


def refusal(tool_name: str, action: str, **context) -> str | None:
    """Asks LumoAuth whether the agent may do the action. Returns the reason of a refusal."""
    answer = lumo.ask(action, context)
    print(f"{tool_name}: {action} {'allowed' if answer['allowed'] else 'refused'}")
    return None if answer["allowed"] else answer["reason"]


@function_tool
def get_subscription(subscription_id: str) -> str:
    """Read one subscription: the customer, the plan and the end of the trial."""
    if reason := refusal("get_subscription", "subscriptions:read", subscription=subscription_id):
        return f"Refused by LumoAuth: {reason}"
    return json.dumps(SUBSCRIPTIONS.get(subscription_id, {}))


@function_tool
def cancel_subscription(subscription_id: str) -> str:
    """Cancel a subscription."""
    if reason := refusal("cancel_subscription", "subscriptions:cancel", subscription=subscription_id):
        # The model reads the reason and can tell the person.
        return f"Refused by LumoAuth: {reason}"
    return f"Cancelled {subscription_id}"


async def needs_person(_context, params: dict, call_id: str) -> bool:
    """The SDK asks this before the tool runs. A refusal of LumoAuth means: a person decides."""
    if refusal("extend_trial", "subscriptions:extend", **params):
        return True
    tokens[call_id] = lumo.access_token
    return False


@function_tool(needs_approval=needs_person)
def extend_trial(context: ToolContext, subscription_id: str, days: int) -> str:
    """Extend the trial of a subscription by a number of days. A person is asked when one is needed."""
    # The token is for this call only, and it works once here. After an
    # approval it names the subscription and the days. Send it to your billing API.
    token = tokens.pop(context.tool_call_id)
    print(f"extend_trial: extended {subscription_id} by {days} days")
    return f"Extended the trial of {subscription_id} by {days} days"


# The SDK sends traces to OpenAI, with OPENAI_API_KEY. Not when another server runs the model.
set_tracing_disabled("OPENAI_BASE_URL" in os.environ)

agent = Agent(
    name="Subscription desk",
    instructions=(
        "You help the support team with subscriptions. Call one tool at a time. "
        "If a tool is refused, do not call it again: say why."
    ),
    # OPENAI_BASE_URL selects another server with the OpenAI Responses API.
    model=os.environ.get("OPENAI_MODEL", "gpt-6.1-terra"),
    tools=[get_subscription, cancel_subscription, extend_trial],
)


async def main() -> None:
    # A task frames the permissions that a person grants during the run.
    jit.create_task(name="Help Northwind Labs with SUB-5150", task_type="support")
    try:
        question = "Show subscription SUB-5150, extend its trial by 14 days, then cancel SUB-5150."
        result = await Runner.run(agent, question)
        while result.interruptions:
            # The run stopped before a tool that needs a person. LumoAuth sends the
            # request to the approvers of the agent and waits (5 minutes at most).
            state = result.to_state()
            for item in result.interruptions:
                args = json.loads(item.arguments)
                subscription_id, days = args["subscription_id"], args["days"]
                justification = f"Extend the trial of {subscription_id} by {days} days."
                print(f"waiting for a person: {justification}")
                decision = jit.request_permission(
                    # The identifier holds the days, so the approval is for this extension only.
                    {"type": "subscriptions", "actions": ["extend"], "identifier": f"{subscription_id}/days-{days}"},
                    justification=justification,
                )
                print(f"decision: {decision['status']}")
                if decision["status"] == "approved":
                    tokens[item.call_id] = jit.get_token(decision["request_id"])
                    state.approve(item)
                else:
                    state.reject(item, rejection_message=f"Not extended: the request was {decision['status']}.")
            result = await Runner.run(agent, state)
        print(f"model: {result.final_output}")
    finally:
        # The end of the task revokes every token that a person granted in it.
        jit.complete_task()


if __name__ == "__main__":
    asyncio.run(main())
