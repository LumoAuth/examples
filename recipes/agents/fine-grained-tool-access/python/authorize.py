# The MCP server asks LumoAuth whether one agent may run one tool.
#
#   python agents/fine-grained-tool-access/python/authorize.py
import os

from lumoauth import LumoAuth

# The application of the MCP server itself gets a client credentials token.
# A server that runs for hours gets a new token before this one expires.
# Reads LUMOAUTH_URL and LUMOAUTH_ORG_ID.
own = LumoAuth().auth.client_credentials(
    os.environ["LUMOAUTH_MCP_CLIENT_ID"],
    os.environ["LUMOAUTH_MCP_CLIENT_SECRET"],
    scopes=["mcp:authorize"],
)
lumo = LumoAuth(token_provider=lambda: own["access_token"])

# In a real MCP server, the caller is the `sub` claim of the token that the
# server verified: agent_<agent ID> for an agent.
caller = os.environ["AGENT_ID"]

for tool in ["refund_invoice", "delete_invoice"]:
    # A refusal is an answer, not an error.
    decision = lumo.mcp.authorize_tool(os.environ["MCP_SERVER_ID"], "agent", caller, tool)
    print(f"{tool}: {'allowed' if decision.allowed else 'denied'}")
