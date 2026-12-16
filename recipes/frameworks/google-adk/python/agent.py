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
if not lumo.authenticate():
    raise SystemExit("The agent could not sign in. Check its client ID and its secret.")
jit = JITContext(lumo)

BOOKINGS = {
    "BKG-6021": {"id": "BKG-6021", "guest": "Maya Chen", "room": "Harbor 4", "date": "2027-03-03"},
}

# The action that each tool asks LumoAuth for, and the tools that a person may allow.
ACTIONS = {"get_booking": "bookings:read", "cancel_booking": "bookings:cancel", "change_booking": "bookings:change"}
A_PERSON_DECIDES = {"change_booking"}
# The token for each change that may run, by the ID of the call.
tokens: dict[str, str] = {}


def get_booking(booking_id: str) -> dict:
    """Read one booking: the guest, the room and the date."""
    return BOOKINGS.get(booking_id, {})


def cancel_booking(booking_id: str) -> dict:
    """Cancel a booking."""
    return {"cancelled": booking_id}


def change_booking(booking_id: str, date: str, tool_context: ToolContext) -> dict:
    """Move a booking to another date (YYYY-MM-DD). A person is asked when one is needed."""
    # The callback stored a token for this call only, and it works once here. After an
    # approval it names the booking and the date. Send it to your booking API.
    token = tokens.pop(tool_context.function_call_id)
    print(f"change_booking: moved {booking_id} to {date}")
    return {"changed": booking_id, "date": date}


def ask_lumoauth(tool, args: dict, tool_context: ToolContext):
    """Runs before every tool. A dict as the answer replaces the call of the tool."""
    action = ACTIONS[tool.name]
    answer = lumo.ask(action, args)
    print(f"{tool.name}: {action} {'allowed' if answer['allowed'] else 'refused'}")
    if answer["allowed"]:
        if tool.name in A_PERSON_DECIDES:
            tokens[tool_context.function_call_id] = lumo.access_token
        return None
    if tool.name not in A_PERSON_DECIDES:
        # The model reads the reason and can tell the person.
        return {"error": f"Refused by LumoAuth: {answer['reason']}"}
    # The agent may not do this by itself. LumoAuth sends the request to the
    # approvers of the agent, and the callback waits for the decision (5 minutes at most).
    justification = f"Move {args['booking_id']} to {args['date']}."
    print(f"waiting for a person: {justification}")
    decision = jit.request_permission(
        # The identifier holds the date, so the approval is for this change only.
        {"type": "bookings", "actions": ["change"], "identifier": f"{args['booking_id']}/{args['date']}"},
        justification=justification,
    )
    print(f"decision: {decision['status']}")
    if decision["status"] != "approved":
        return {"error": f"Not moved: the request was {decision['status']}."}
    tokens[tool_context.function_call_id] = jit.get_token(decision["request_id"])
    return None


def choose_model():
    """Gemini, or a model behind an OpenAI-compatible server when OPENAI_MODEL is set."""
    if name := os.environ.get("OPENAI_MODEL"):
        # Needs `pip install litellm`. Reads OPENAI_BASE_URL and OPENAI_API_KEY.
        from google.adk.models.lite_llm import LiteLlm

        return LiteLlm(model=f"openai/{name}")
    return os.environ.get("GOOGLE_MODEL", "gemini-3.8-flash")


agent = Agent(
    name="room_bookings",
    model=choose_model(),
    instruction=(
        "You help the front desk with room bookings. Do what the person asks, without asking back. "
        "Call one tool at a time. If a tool is refused, do not call it again, and go on with the next step. "
        "End with a sentence about each step, and say why a step was refused."
    ),
    tools=[get_booking, cancel_booking, change_booking],
    before_tool_callback=ask_lumoauth,
)


async def main() -> None:
    runner = InMemoryRunner(agent=agent, app_name="room-bookings")
    session = await runner.session_service.create_session(app_name="room-bookings", user_id="front-desk")
    question = "Show booking BKG-6021, move it to 2027-03-05, then cancel BKG-6021."
    request = types.Content(role="user", parts=[types.Part(text=question)])
    # A task frames the permissions that a person grants during the run.
    jit.create_task(name="Change booking BKG-6021", task_type="front-desk")
    try:
        async for event in runner.run_async(user_id="front-desk", session_id=session.id, new_message=request):
            if event.is_final_response() and event.content and event.content.parts:
                text = "".join(part.text or "" for part in event.content.parts if not part.thought)
                print(f"model: {text or '(no text)'}")
    finally:
        # The end of the task revokes every token that a person granted in it.
        jit.complete_task()


if __name__ == "__main__":
    asyncio.run(main())
