"""An agent gets a Google Calendar token of one person from the Token Vault,
and reads the calendars of that person.

    python delegation/connected-accounts/python/vault.py
"""
import os

import requests
from lumoauth import LumoAuthAgent, LumoAuthApiError
from lumoauth_fastmcp import LumoVaultClient

issuer = f"{os.environ.get('LUMOAUTH_URL', 'https://app.lumoauth.dev')}/orgs/{os.environ['LUMOAUTH_ORG_ID']}/api/v1"

# Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
# The agent never holds the Google credentials of the person.
agent = LumoAuthAgent()
if not agent.authenticate():
    raise SystemExit("The agent could not authenticate. Check its ID and its secret.")
vault = LumoVaultClient(issuer=issuer, token_provider=lambda: agent.access_token)

# The connections that this agent may use.
for c in vault.list_connections():
    print(f"connection: {c['name']} ({c['provider']}), {c['linked_users']} linked")

# A short-lived token of the connection, for one person. LumoAuth keeps the
# refresh token, and refreshes the access token when needed.
person = os.environ["PERSON"]
try:
    token = vault.get_token(os.environ["CONNECTION_ID"], user_id=person)
except LumoAuthApiError as error:
    raise SystemExit(f"token for {person}: refused ({error.code})")
print(f"token for {person}: expires {token.expires_at}")

# The agent calls Google with the token of the person.
calendars = requests.get(
    "https://www.googleapis.com/calendar/v3/users/me/calendarList",
    headers={"Authorization": f"Bearer {token.access_token}"},
    timeout=10,
)
print(f"calendars: {len(calendars.json()['items'])}")
