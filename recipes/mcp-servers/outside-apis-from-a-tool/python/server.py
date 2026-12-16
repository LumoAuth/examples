"""An MCP server on FastMCP with a tool that reads the issues of the person who
calls it, at Gitea or GitHub.

    python mcp-servers/outside-apis-from-a-tool/python/server.py

It listens on http://localhost:3004/mcp, the resource URI of the registration.
"""

import os

import requests
from fastmcp import FastMCP
from lumoauth import LumoAuthAgent
from lumoauth.errors import LumoAuthApiError
from lumoauth_fastmcp import LumoAuthProvider, require_user

# Reads LUMOAUTH_ORG_ID and LUMOAUTH_MCP_SERVER_ID.
auth = LumoAuthProvider()
mcp = FastMCP("Engineering", auth=auth)

# The Token Vault answers only to an agent. The server signs in as its own
# agent, with AGENT_CLIENT_ID and AGENT_CLIENT_SECRET, and renews the token
# when it expires.
agent = LumoAuthAgent()


def agent_token() -> str:
    agent.ensure_authenticated()
    return agent.access_token


vault = auth.vault(token_provider=agent_token)

CONNECTION_ID = os.environ["CONNECTION_ID"]
# The API of the connection. The token of the person goes only to this address.
ISSUES_URL = os.environ.get("ISSUES_URL", "https://api.github.com/issues")
LINK_PAGE = os.environ.get("LUMOAUTH_URL", "https://app.lumoauth.dev").rstrip("/") + "/account/connections"


# A person must stand behind the call: the person, or an agent that acts for
# the person. An agent that acts for nobody does not see the tool.
@mcp.tool(auth=require_user(allow_delegation=True))
def my_issues() -> str:
    """List the open issues that are assigned to you."""
    try:
        # The vault reads the person from the verified token of this call, and
        # returns a short-lived token for the linked account of that person.
        account = vault.get_token(CONNECTION_ID)
    except LumoAuthApiError as error:
        if error.code in ("grant_not_found", "grant_revoked", "grant_expired", "refresh_failed"):
            return f"Link your account first, under Accounts agents can use: {LINK_PAGE}"
        raise

    # Gitea and GitHub use the same names for the fields of an issue.
    response = requests.get(ISSUES_URL, headers={**account.headers(), "Accept": "application/json"}, timeout=10)
    response.raise_for_status()
    issues = [f"{i['repository']['full_name']}#{i['number']} {i['title']}" for i in response.json()]
    return "\n".join(issues) or "No open issues."


if __name__ == "__main__":
    mcp.run(transport="http", port=int(os.environ.get("PORT", "3004")))
