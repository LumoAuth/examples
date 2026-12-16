"""An Agno agent whose tools ask LumoAuth before they run.

The agent may track shipments. It may not delete one, and LumoAuth tells the
model why. Rerouting a shipment needs a confirmation: the run pauses, a
person decides in LumoAuth, and the run continues with the decision.

    cd frameworks/agno/python
    python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
    .venv/bin/python agent.py
"""
import json
import os

from agno.agent import Agent
from agno.models.openai import OpenAIResponses
from agno.tools import tool
from lumoauth import JITContext, LumoAuthAgent

# The agent signs in as itself, with the client credentials grant.
# Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
lumo = LumoAuthAgent()
if not lumo.authenticate():
    raise SystemExit("The agent could not sign in. Check its client ID and its secret.")
jit = JITContext(lumo)

SHIPMENTS = {
    "SHP-4410": {"id": "SHP-4410", "customer": "Northwind Labs", "status": "in transit", "destination": "Denver"}
}
# The token for each reroute that may run, by shipment and destination.
tokens: dict[tuple[str, str], str] = {}


def refusal(tool_name: str, action: str, **context) -> str | None:
    """Asks LumoAuth whether the agent may do the action. Returns the reason of a refusal."""
    answer = lumo.ask(action, context)
    print(f"{tool_name}: {action} {'allowed' if answer['allowed'] else 'refused'}")
    return None if answer["allowed"] else answer["reason"]


@tool
def track_shipment(shipment_id: str) -> str:
    """Read the status and the destination of a shipment."""
    if reason := refusal("track_shipment", "shipments:read", shipment=shipment_id):
        return f"Refused by LumoAuth: {reason}"
    return json.dumps(SHIPMENTS.get(shipment_id, {}))


@tool
def delete_shipment(shipment_id: str) -> str:
    """Delete a shipment."""
    if reason := refusal("delete_shipment", "shipments:delete", shipment=shipment_id):
        # The model reads the reason and can tell the person.
        return f"Refused by LumoAuth: {reason}"
    return f"Deleted {shipment_id}"


# Agno pauses the run before this tool, until the program confirms the call.
@tool(requires_confirmation=True)
def reroute_shipment(shipment_id: str, destination: str) -> str:
    """Send a shipment to another destination. A person is asked when one is needed."""
    # The token is for this reroute only, and it works once here. After an
    # approval it names the shipment and the destination. Send it to your shipping API.
    token = tokens.pop((shipment_id, destination))
    print(f"reroute_shipment: rerouted {shipment_id} to {destination}")
    return f"Rerouted {shipment_id} to {destination}"


def confirm(requirement) -> None:
    """Confirms a paused tool call when LumoAuth allows it, or when a person approves it."""
    args = requirement.tool_execution.tool_args
    shipment_id, destination = args["shipment_id"], args["destination"]
    if refusal("reroute_shipment", "shipments:reroute", **args) is None:
        tokens[shipment_id, destination] = lumo.access_token
        requirement.confirm()
        return
    # The agent may not reroute by itself. LumoAuth sends the request to the
    # approvers of the agent and waits for the decision (5 minutes at most).
    justification = f"Reroute {shipment_id} to {destination}."
    print(f"waiting for a person: {justification}")
    decision = jit.request_permission(
        # The identifier holds the destination, so the approval is for this reroute only.
        {"type": "shipments", "actions": ["reroute"], "identifier": f"{shipment_id}/to-{destination}"},
        justification=justification,
    )
    print(f"decision: {decision['status']}")
    if decision["status"] == "approved":
        tokens[shipment_id, destination] = jit.get_token(decision["request_id"])
        requirement.confirm()
    else:
        requirement.reject(note=f"Not rerouted: the request was {decision['status']}.")


agent = Agent(
    # OPENAI_BASE_URL selects another server with the OpenAI Responses API.
    model=OpenAIResponses(id=os.environ.get("OPENAI_MODEL", "gpt-6.1-terra")),
    tools=[track_shipment, delete_shipment, reroute_shipment],
    instructions=(
        "You help the logistics team. Call one tool at a time, in the order that the person asks for. "
        "If a tool is refused, do not call it again: say why."
    ),
)


if __name__ == "__main__":
    # A task frames the permissions that a person grants during the run.
    jit.create_task(name="Reroute shipment SHP-4410", task_type="logistics")
    try:
        run = agent.run("Track shipment SHP-4410, reroute it to Boulder, then delete SHP-4410.")
        while run.is_paused:
            for requirement in run.active_requirements:
                if requirement.needs_confirmation:
                    confirm(requirement)
            run = agent.continue_run(run_response=run, requirements=run.requirements)
        print(f"model: {run.content}")
    finally:
        # The end of the task revokes every token that a person granted in it.
        jit.complete_task()
