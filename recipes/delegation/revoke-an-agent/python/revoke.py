"""Your app ends the access of an agent to one person: it revokes the refresh
token of that person. Every token that the agent got for the person stops.

    python delegation/revoke-an-agent/python/revoke.py
"""
import os

import requests
from lumoauth import DelegationChain, LumoAuth, LumoAuthAgent, LumoAuthApiError

api = f"{os.environ.get('LUMOAUTH_URL', 'https://app.lumoauth.dev')}/orgs/{os.environ['LUMOAUTH_ORG_ID']}/api/v1"

# Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
agent = LumoAuthAgent()
if not agent.authenticate():
    raise SystemExit("The agent could not authenticate. Check its ID and its secret.")
chain = DelegationChain(agent)
chain.set_user_token("jordan", os.environ["USER_ACCESS_TOKEN"])
delegated = chain.exchange("jordan", ["calendar:read"])


def status(token: str) -> str:
    """The agent asks LumoAuth whether its token for the person still works."""
    answer = requests.post(
        f"{api}/oauth/introspect",
        data={"token": token},
        auth=(os.environ["AGENT_CLIENT_ID"], os.environ["AGENT_CLIENT_SECRET"]),
        timeout=10,
    )
    return "active" if answer.json().get("active") else "inactive"


print(f"token of the agent for the person: {status(delegated)}")

# The app received the refresh token at sign-in, so the app revokes it: a
# client can revoke only its own tokens. Acme Calendar is a public
# application, so its client ID is enough.
LumoAuth().auth.revoke(
    os.environ["USER_REFRESH_TOKEN"], token_type_hint="refresh_token", client_id=os.environ["LUMOAUTH_CLIENT_ID"]
)
print("the app revoked the refresh token of the person")
print(f"token of the agent for the person: {status(delegated)}")

# The access token of the person ended with the refresh token.
try:
    chain.exchange("jordan", ["calendar:read"])
    print("new exchange: granted")
except LumoAuthApiError as error:
    print(f"new exchange: refused ({error.code})")
