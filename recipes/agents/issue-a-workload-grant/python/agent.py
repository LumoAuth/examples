"""Your agent gets a token for the API of a partner. LumoAuth signs a grant
for the agent, and the authorization server of the partner exchanges it.
The agent holds no secret from the partner.

    python agents/issue-a-workload-grant/python/agent.py
"""
import os
from urllib.parse import urlsplit

import requests
from lumoauth import LumoAuth, LumoAuthAgent, verify_access_token

issuer = LumoAuth().issuer  # from LUMOAUTH_URL and LUMOAUTH_ORG_ID
partner = os.environ["PARTNER_ISSUER"]
tickets = "https://tickets.example.com/mcp"

# 1. The agent signs in to its own organization. It asks for no scope: a
#    token with fewer scopes cannot request a grant.
#    Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
agent = LumoAuthAgent()
if not agent.authenticate():
    raise SystemExit("The agent could not get a token. Check AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.")


def request_grant(scope):
    """2. The agent asks LumoAuth for a grant for the authorization server of the
    partner. The own token of the agent is the credential."""
    return requests.post(
        f"{issuer}/oauth/token",
        data={
            "grant_type": "urn:ietf:params:oauth:grant-type:token-exchange",
            "requested_token_type": "urn:ietf:params:oauth:token-type:wag",
            "audience": partner,
            "subject_token": agent.access_token,
            "subject_token_type": "urn:ietf:params:oauth:token-type:access_token",
            "scope": scope,
        },
    ).json()


issued = request_grant("tickets:read")
if "access_token" not in issued:
    raise SystemExit(f"{issued['error']}: {issued['error_description']}")
grant = issued["access_token"]  # a grant, not an access token
print(f"grant: valid for {issued['expires_in']} s, scope {issued['scope']}")

# 3. The metadata of the partner names its token endpoint (RFC 8414).
parts = urlsplit(partner)
metadata = requests.get(
    f"{parts.scheme}://{parts.netloc}/.well-known/oauth-authorization-server{parts.path.rstrip('/')}"
).json()
if metadata["issuer"] != partner:
    raise SystemExit("The metadata belongs to another issuer.")


def redeem():
    """4. The agent sends the grant there, with the one API that it will call."""
    return requests.post(
        metadata["token_endpoint"],
        data={"grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer", "assertion": grant, "resource": tickets},
    ).json()


token = redeem()
if "access_token" not in token:
    raise SystemExit(f"{token['error']}: {token['error_description']}")
print(f"token of the partner: {token['token_type']}, {token['expires_in']} s, scope {token['scope']}")

# 5. The API of the partner trusts its own authorization server, not yours.
claims = verify_access_token(token["access_token"], issuer=partner, resource=tickets)
print(f"tickets API of the partner: accepted, scope {claims.scope}")

# 6. A grant works once, and it never holds a scope that you did not list.
print(f"the same grant again: {redeem().get('error')}")
print(f"a scope that is not listed: {request_grant('tickets:delete').get('error')}")
