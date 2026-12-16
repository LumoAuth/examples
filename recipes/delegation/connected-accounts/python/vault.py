"""An agent gets a token for the outside account of one person from the Token
Vault, and calls the outside API with it.

    python delegation/connected-accounts/python/vault.py
"""
import os
from urllib.parse import urlparse

import requests
from lumoauth import LumoAuthAgent, LumoAuthApiError
from lumoauth_fastmcp import LumoVaultClient

issuer = f"{os.environ.get('LUMOAUTH_URL', 'https://app.lumoauth.dev')}/orgs/{os.environ['LUMOAUTH_ORG_ID']}/api/v1"

# Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
# The agent never holds the credentials of the person.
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

# The agent calls the outside API with the token of the person.
url = os.environ["OUTSIDE_API_URL"]
outside = requests.get(url, headers={"Authorization": f"Bearer {token.access_token}"}, timeout=10)
outside.raise_for_status()
# Gitea answers with a list. Google answers with an object that holds one.
answered = outside.json()
items = answered["items"] if isinstance(answered, dict) else answered
print(f"{urlparse(url).path}: {len(items)} items")
