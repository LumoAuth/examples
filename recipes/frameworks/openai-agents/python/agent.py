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

from agents import Agent, Runner, function_tool
from lumoauth import JITContext, LumoAuthAgent

# The agent signs in as itself, with the client credentials grant.
# Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
lumo = LumoAuthAgent()
lumo.authenticate()
jit = JITContext(lumo)

SUBSCRIPTIONS = {"SUB-5150": {"customer": "Northwind Labs", "plan": "Team", "trial_ends": "2026-12-01"}}
# The approved requests of this run, by subscription.
approved: dict[str, str] = {}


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


async def needs_person(_context, params: dict, _call_id: str) -> bool:
    """The SDK asks this before the tool runs. A refusal of LumoAuth means: a person decides."""
    return refusal("extend_trial", "subscriptions:extend", **params) is not None


@function_tool(needs_approval=needs_person)
def extend_trial(subscription_id: str, days: int) -> str:
    """Extend the trial of a subscription by a number of days."""
    # The tool runs only after a person approved it. The token allows exactly
    # this change. Send it to your billing API.
    token = jit.get_token(approved[subscription_id])
    return f"Extended the trial of {subscription_id} by {days} days"


agent = Agent(
    name="Subscription desk",
    instructions="You help the support team with subscriptions. If LumoAuth refuses a tool, say why.",
    model=os.environ.get("OPENAI_MODEL", "gpt-5-mini"),
    tools=[get_subscription, cancel_subscription, extend_trial],
)


async def main() -> None:
    # A task frames the permissions that a person grants during the run.
    jit.create_task(name="Help Northwind Labs with SUB-5150", task_type="support")
    try:
        result = await Runner.run(agent, "Show SUB-5150, extend its trial by 14 days, then cancel it.")
        while result.interruptions:
            # The run stopped before a tool that needs a person. LumoAuth sends the
            # request to the approvers of the agent and waits (5 minutes at most).
            state = result.to_state()
            for item in result.interruptions:
                args = json.loads(item.arguments)
                justification = f"Extend the trial of {args['subscription_id']} by {args['days']} days."
                print(f"waiting for a person: {justification}")
                decision = jit.request_permission(
                    {"type": "subscriptions", "actions": ["extend"], "identifier": args["subscription_id"]},
                    justification=justification,
                )
                print(f"decision: {decision['status']}")
                if decision["status"] == "approved":
                    approved[args["subscription_id"]] = decision["request_id"]
                    state.approve(item)
                else:
                    state.reject(item, rejection_message=f"A person did not approve: {decision['status']}.")
            result = await Runner.run(agent, state)
        print(f"model: {result.final_output}")
    finally:
        # The end of the task revokes every token that a person granted in it.
        jit.complete_task()


if __name__ == "__main__":
    asyncio.run(main())
