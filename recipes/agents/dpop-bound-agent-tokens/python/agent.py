"""An agent binds its token to a key that it creates at start, and proves
with each call that it holds that key.

    python agents/dpop-bound-agent-tokens/python/agent.py
"""
import requests

from lumoauth import LumoAuthAgent

# 1. A new key for this process. It stays in memory and is never stored.
# Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
agent = LumoAuthAgent(dpop=True)

# 2. The token request carries a proof, so LumoAuth binds the token to the key.
if not agent.authenticate():
    raise SystemExit("The agent could not get a token. Check AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.")
print(f"token type: {agent.token_type}")
print(f"key thumbprint: {agent.dpop.thumbprint}")

# 3. A call with the token and a new proof. The proof names the method, the
#    address and the token, so it is of no use for another call.
url = f"{agent.base_url}/orgs/{agent.org_id}/api/v1/agents/me"
with_proof = requests.get(url, headers=agent.dpop_headers("GET", url))
print(f"with a proof: {with_proof.status_code}")

# 4. The same token without a proof, as a thief would send it.
without_proof = requests.get(url, headers={"Authorization": f"Bearer {agent.access_token}"})
print(f"without a proof: {without_proof.status_code}")
