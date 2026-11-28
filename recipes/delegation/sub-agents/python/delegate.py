"""A parent agent acts for a person, and hands part of the work to a
sub-agent with fewer rights. The token of the sub-agent records the chain.

    python delegation/sub-agents/python/delegate.py
"""
import os

from lumoauth import DelegationChain, LumoAuthAgent, LumoAuthApiError

# Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
planner = LumoAuthAgent()
finder = LumoAuthAgent(
    client_id=os.environ["SUB_AGENT_CLIENT_ID"],
    client_secret=os.environ["SUB_AGENT_CLIENT_SECRET"],
)
if not planner.authenticate() or not finder.authenticate():
    raise SystemExit("An agent could not authenticate. Check its ID and its secret.")

# The parent acts for the person, with both scopes that the person allowed.
chain = DelegationChain(planner)
chain.set_user_token("jordan", os.environ["USER_ACCESS_TOKEN"])
chain.exchange("jordan", ["calendar:read", "calendar:write"])

# The sub-agent sends its own token to the parent. The parent passes on
# only the scope that the work needs.
finder_token = finder.access_token
token = chain.delegate_to_sub_agent("jordan", finder_token, ["calendar:read"])
print(f"subject: {DelegationChain.get_subject(token)} (the person)")
# The actors, from the agent that acts now back to the first one.
print(f"chain: {', '.join(DelegationChain.parse_actor_chain(token))}")

# More than the sub-agent may do, or more than the parent holds: LumoAuth refuses.
for scope in ["calendar:write", "contacts:read"]:
    try:
        chain.delegate_to_sub_agent("jordan", finder_token, [scope])
        print(f"{scope} for the sub-agent: granted")
    except LumoAuthApiError as error:
        print(f"{scope} for the sub-agent: refused ({error.code})")
