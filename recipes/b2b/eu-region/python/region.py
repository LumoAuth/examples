"""Point the agent SDK at the EU region, get a token, and check its issuer.

    python b2b/eu-region/python/region.py
"""

import os

import jwt
from lumoauth import LumoAuthAgent

# The EU region has its own address. An organization exists in one region
# only, so the address and the organization belong together. The client for
# your backend, LumoAuth, takes the same argument, `base_url`.
base_url = os.environ.get("LUMOAUTH_URL", "https://eu.app.lumoauth.dev")

# Reads LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
agent = LumoAuthAgent(base_url=base_url)
print(f"server: {base_url}")

# The issuer of the token names the region that signed it. The program only
# reads the claim: the API that receives the token checks the signature.
if not agent.authenticate():
    raise SystemExit("The agent could not get a token. Check AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.")
claims = jwt.decode(agent.access_token, options={"verify_signature": False})
print(f"issuer: {claims['iss']}")
