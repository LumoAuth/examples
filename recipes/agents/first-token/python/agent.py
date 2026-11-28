"""An agent gets a token with its client ID and secret, and reads its own
identity.

    python agents/first-token/python/agent.py
"""
from lumoauth import LumoAuthAgent

# Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
agent = LumoAuthAgent()

# The agent asks for no scope, so the token carries all of its capabilities.
if not agent.authenticate():
    raise SystemExit("The agent could not get a token. Check AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.")
print(f"token scope: {' '.join(agent.token_scopes)}")

# The agent asks who it is, with its own token.
me = agent.get_identity()
identity = me["identity"]
print(f"agent: {identity['agent_id']} ({identity['status']}) in {identity['tenant']}")
print(f"capabilities: {' '.join(me['capabilities'])}")

# The budget holds the limits of the agent and its usage. An agent stops
# here when a limit is reached, because the next call would get 429.
print(f"budget spent: {'yes' if agent.is_budget_exhausted() else 'no'}")
