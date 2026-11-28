"""An agent signs in with a private key in place of a secret.

    python agents/key-instead-of-secret/python/agent.py
"""
import os

from lumoauth import ClientAssertionSigner, LumoAuthAgent

# The signer holds the private key. The key ID tells LumoAuth which of the
# registered public keys verifies the signature.
signer = ClientAssertionSigner.from_pem(os.environ["AGENT_PRIVATE_KEY"], key_id=os.environ["AGENT_KEY_ID"])
print(f"key: {signer.key_id} ({signer.alg})")

# Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID and AGENT_CLIENT_ID.
agent = LumoAuthAgent(private_key=signer)

# For each token request the agent signs a new assertion, a JWT that is
# valid for 60 seconds and for one use. No secret is sent.
if not agent.authenticate():
    raise SystemExit("The agent could not get a token. Check AGENT_PRIVATE_KEY and AGENT_KEY_ID.")
print(f"token scope: {' '.join(agent.token_scopes)}")

# The token works like the token of any other agent.
identity = agent.get_identity()["identity"]
print(f"agent: {identity['agent_id']} ({identity['status']})")
