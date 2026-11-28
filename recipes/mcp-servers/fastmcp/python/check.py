"""Calls the server three ways: without a token, with the token of an agent,
and for a tool that the token does not cover.

    python mcp-servers/fastmcp/python/check.py

Start the server first, in another terminal.
"""

import asyncio
import os
import re

import requests
from fastmcp import Client
from fastmcp.exceptions import ToolError

MCP_URL = os.environ.get("MCP_URL", "http://localhost:3000/mcp")
LUMOAUTH_URL = os.environ.get("LUMOAUTH_URL", "https://app.lumoauth.dev").rstrip("/")
API = f"{LUMOAUTH_URL}/orgs/{os.environ['LUMOAUTH_ORG_ID']}/api/v1"

# 1. Without a token, the server answers 401 and says where its metadata is.
answer = requests.post(MCP_URL, json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"}, timeout=10)
challenge = answer.headers["WWW-Authenticate"]
print(f"no token: {answer.status_code} {challenge}")

# The metadata names the resource. A token must be issued for exactly that resource.
metadata_url = re.search(r'resource_metadata="([^"]+)"', challenge).group(1)
resource = requests.get(metadata_url, timeout=10).json()["resource"]

# 2. Get a test token for the agent from the Admin API. An agent that runs by
#    itself asks the token endpoint with its own credential instead.
token = requests.post(
    f"{API}/admin/agents/{os.environ['MCP_AGENT_ID']}/token",
    headers={"X-API-Key": os.environ["LUMOAUTH_API_KEY"]},
    json={"resource": resource, "expiresIn": 300},
    timeout=10,
).json()["data"]["accessToken"]


async def main() -> None:
    async with Client(MCP_URL, auth=token) as client:
        tools = await client.list_tools()
        print("tools:", ", ".join(sorted(tool.name for tool in tools)))
        result = await client.call_tool("whoami")
        print("whoami:", result.data)

        # 3. The agent holds invoices:read only, so the server refuses the refund.
        try:
            await client.call_tool("refund", {"invoice_id": "INV-1001"})
            print("refund: allowed")
        except ToolError as error:
            print("refund: refused:", error)


asyncio.run(main())
