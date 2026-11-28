"""A Google ADK agent that asks LumoAuth in a callback before each tool runs.

The agent may read room bookings. It may not cancel one, and LumoAuth tells
the model why. To change a booking it needs a person: the callback asks
LumoAuth for a just-in-time permission and waits for the decision.

    cd frameworks/google-adk/python
    python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
    .venv/bin/python agent.py
"""
import asyncio
import os

from google.adk.agents import Agent
from google.adk.runners import InMemoryRunner
from google.adk.tools import ToolContext
from google.genai import types
from lumoauth import JITContext, LumoAuthAgent

# The agent gets its token from LumoAuth, with the client credentials grant.
# Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
lumo = LumoAuthAgent()
lumo.authenticate()
jit = JITContext(lumo)

BOOKINGS = {"BKG-6021": {"guest": "Maya Chen", "room": "Harbor 4", "date": "2026-12-03"}}

# The action that each tool asks LumoAuth for, and the tools that a person may allow.
ACTIONS = {"get_booking": "bookings:read", "cancel_booking": "bookings:cancel", "change_booking": "bookings:change"}
A_PERSON_DECIDES = {"change_booking"}


def get_booking(booking_id: str) -> dict:
    """Read one booking: the guest, the room and the date."""
    return BOOKINGS.get(booking_id, {})


def cancel_booking(booking_id: str) -> dict:
    """Cancel a booking."""
    return {"cancelled": booking_id}


def change_booking(booking_id: str, date: str, tool_context: ToolContext) -> dict:
    """Move a booking to another date."""
    # The callback approved this call. Its token allows exactly this change:
    # send it to your booking API.
    token = tool_context.state.get("approval_token")
    return {"changed": booking_id, "date": date}


def ask_lumoauth(tool, args: dict, tool_context: ToolContext):
    """Runs before every tool. A dict as the answer replaces the call of the tool."""
    action = ACTIONS[tool.name]
    answer = lumo.ask(action, args)
    print(f"{tool.name}: {action} {'allowed' if answer['allowed'] else 'refused'}")
    if answer["allowed"]:
        return None
    if tool.name not in A_PERSON_DECIDES:
        # The model reads the reason and can tell the person.
        return {"error": f"Refused by LumoAuth: {answer['reason']}"}
    # The agent may not do this by itself. LumoAuth sends the request to the
    # approvers of the agent, and the callback waits for the decision (5 minutes at most).
    justification = f"Move {args['booking_id']} to {args['date']}."
    print(f"waiting for a person: {justification}")
    decision = jit.request_permission(
        {"type": "bookings", "actions": ["change"], "identifier": args["booking_id"]}, justification=justification
    )
    print(f"decision: {decision['status']}")
    if decision["status"] != "approved":
        return {"error": f"A person did not approve: {decision['status']}."}
    tool_context.state["approval_token"] = jit.get_token(decision["request_id"])
    return None


agent = Agent(
    name="room_bookings",
    model=os.environ.get("GOOGLE_MODEL", "gemini-2.5-flash"),
    instruction="You help the front desk with room bookings. If LumoAuth refuses a tool, say why.",
    tools=[get_booking, cancel_booking, change_booking],
    before_tool_callback=ask_lumoauth,
)


async def main() -> None:
    runner = InMemoryRunner(agent=agent, app_name="room-bookings")
    session = await runner.session_service.create_session(app_name="room-bookings", user_id="front-desk")
    request = types.Content(role="user", parts=[types.Part(text="Show BKG-6021, move it to 2026-12-05, then cancel it.")])
    # A task frames the permissions that a person grants during the run.
    jit.create_task(name="Change booking BKG-6021", task_type="front-desk")
    try:
        async for event in runner.run_async(user_id="front-desk", session_id=session.id, new_message=request):
            if event.is_final_response() and event.content and event.content.parts:
                print(f"model: {event.content.parts[0].text}")
    finally:
        # The end of the task revokes every token that a person granted in it.
        jit.complete_task()


if __name__ == "__main__":
    asyncio.run(main())
