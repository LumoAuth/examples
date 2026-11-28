"""Two agents ask the server for its tools and try a refund.

    python mcp-servers/per-tool-authorization/python/check.py

Start the server first, in another terminal.
"""

import asyncio
import os

import requests
from fastmcp import Client
from fastmcp.exceptions import ToolError

MCP_URL = os.environ.get("MCP_URL", "http://localhost:3002/mcp")
LUMOAUTH_URL = os.environ.get("LUMOAUTH_URL", "https://app.lumoauth.dev").rstrip("/")
API = f"{LUMOAUTH_URL}/orgs/{os.environ['LUMOAUTH_ORG_ID']}/api/v1"


def token_for(agent_id: str) -> str:
    """A test token for an agent, from the Admin API. An agent that runs by
    itself asks the token endpoint with its own credential instead."""
    issued = requests.post(
        f"{API}/admin/agents/{agent_id}/token",
        headers={"X-API-Key": os.environ["LUMOAUTH_API_KEY"]},
        json={"resource": MCP_URL, "expiresIn": 300},
        timeout=10,
    )
    return issued.json()["data"]["accessToken"]


async def main() -> None:
    agents = [("invoice-reader", os.environ["MCP_AGENT_ID"]), ("refund-agent", os.environ["MCP_OTHER_AGENT_ID"])]
    for name, agent_id in agents:
        async with Client(MCP_URL, auth=token_for(agent_id)) as client:
            # Each agent receives its own list.
            tools = await client.list_tools()
            print(f"{name}: tools: {', '.join(sorted(tool.name for tool in tools))}")

            # A call to a tool outside the list is refused too.
            try:
                result = await client.call_tool("refund", {"invoice_id": "INV-1001"})
                print(f"{name}: refund: {result.content[0].text}")
            except ToolError:
                print(f"{name}: refund: refused")


asyncio.run(main())
