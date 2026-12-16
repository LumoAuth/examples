"""An agent of another platform gets a token for your tickets API. The
platform signs a grant, and LumoAuth exchanges it. Nobody registered the
agent, and the agent holds no secret from you.

    python agents/workload-authorization-grant/python/platform_agent.py
"""
import os
import time
import uuid

import jwt
import requests
from lumoauth import LumoAuth, verify_access_token

issuer = LumoAuth().issuer  # from LUMOAUTH_URL and LUMOAUTH_ORG_ID
tickets = "https://tickets.example.com/mcp"


def sign_grant(**claims):
    """The part of the platform: a short statement about one of its agents, signed
    with the key of the platform. It names your organization as the audience."""
    now = int(time.time())
    return jwt.encode(
        {
            "iss": "https://agents.platform.example",
            "sub": "agent-7f3a",
            "aud": issuer,
            "jti": str(uuid.uuid4()),
            "iat": now,
            "exp": now + 120,
            "nickname": "Ticket helper",
            **claims,
        },
        os.environ["PLATFORM_PRIVATE_KEY"],
        algorithm="RS256",
        headers={"typ": "oauth-wag+jwt", "kid": os.environ["PLATFORM_KEY_ID"]},
    )


def redeem(grant, resource):
    """The part of the agent: it sends the grant, with the one API that it will
    call. The grant is the credential, so there is no client ID and no secret."""
    return requests.post(
        f"{issuer}/oauth/token",
        data={"grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer", "assertion": grant, "resource": resource},
    ).json()


# 1. The first grant of an agent adds the agent to your organization.
grant = sign_grant()
token = redeem(grant, tickets)
if "access_token" not in token:
    raise SystemExit(f"{token['error']}: {token['error_description']}")
print(f"token: {token['token_type']}, {token['expires_in']} s, scope {token['scope']}")

# 2. Your API verifies the token as it verifies the token of every agent.
claims = verify_access_token(token["access_token"], issuer=issuer, resource=tickets)
print(f"tickets API: accepted, agent {claims.client_id}, scope {claims.scope}")

# 3. A claim of the platform gives more scopes, by the rule of your registration.
member = redeem(sign_grant(roles=["databases-team"]), tickets)
print(f"with the role databases-team: {member.get('scope')}")

# 4. A grant works once, and only for the APIs that you listed.
print(f"the same grant again: {redeem(grant, tickets).get('error')}")
print(f"another API: {redeem(sign_grant(), 'https://billing.example.com').get('error')}")
