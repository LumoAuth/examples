"""An agent exchanges the token of a person for a token in which it acts for
that person.

    python delegation/act-for-a-user/python/act.py
"""
import os

from lumoauth import DelegationChain, LumoAuthAgent

calendar_api = os.environ.get("CALENDAR_API_URL", "https://calendar.example.com")

# Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
agent = LumoAuthAgent()
if not agent.authenticate():
    raise SystemExit("The agent could not authenticate. Check its ID and its secret.")
chain = DelegationChain(agent)

# The token that your app received when the person signed in and allowed calendar:read.
chain.set_user_token("jordan", os.environ["USER_ACCESS_TOKEN"])

# The person is the subject, the agent is the actor. The scope can only
# shrink, and the resource names the API that will receive the token.
token = chain.exchange("jordan", ["calendar:read"], resource=calendar_api)

# What the calendar API reads after it has verified the token.
print(f"subject: {DelegationChain.get_subject(token)} (the person)")
print(f"actor: {DelegationChain.parse_actor_chain(token)[0]} (the agent)")
