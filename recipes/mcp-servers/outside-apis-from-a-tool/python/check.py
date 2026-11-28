"""Calls the server three ways: without a token, as an agent that acts for
nobody, and as a person who signs in.

    python mcp-servers/outside-apis-from-a-tool/python/check.py

Start the server first, in another terminal. Your browser opens on the
sign-in page of LumoAuth. Sign in and approve.
"""

import asyncio
import os
from urllib.parse import urlparse

import requests
from fastmcp import Client
from fastmcp.client.auth import OAuth
from fastmcp.client.transports import StreamableHttpTransport
from fastmcp.exceptions import ToolError

MCP_URL = os.environ.get("MCP_URL", "http://localhost:3004/mcp")
REDIRECT_URI = os.environ.get("MCP_CLIENT_REDIRECT_URI", "http://localhost:8765/callback")
LUMOAUTH_URL = os.environ.get("LUMOAUTH_URL", "https://app.lumoauth.dev").rstrip("/")
API = f"{LUMOAUTH_URL}/orgs/{os.environ['LUMOAUTH_ORG_ID']}/api/v1"


async def call(auth) -> str:
    async with Client(StreamableHttpTransport(MCP_URL, auth=auth)) as client:
        try:
            result = await client.call_tool("my_github_issues")
            return result.content[0].text
        except ToolError as error:
            return f"refused: {error}"


async def main() -> None:
    # 1. Without a token, the server answers 401 and says where its metadata is.
    answer = requests.post(MCP_URL, json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"},
                           headers={"Accept": "application/json, text/event-stream"}, timeout=10)
    print(f"no token: {answer.status_code} {answer.headers.get('WWW-Authenticate')}")

    # 2. A test token of the agent triage-bot, from the Admin API. The agent
    #    acts for nobody, so the tool is not for it.
    issued = requests.post(
        f"{API}/admin/agents/{os.environ['MCP_AGENT_ID']}/token",
        headers={"X-API-Key": os.environ["LUMOAUTH_API_KEY"]},
        json={"resource": MCP_URL, "expiresIn": 300},
        timeout=10,
    )
    issued.raise_for_status()
    print(f"agent: {await call(issued.json()['data']['accessToken'])}")

    # 3. A person signs in. FastMCP runs the authorization code flow with
    #    PKCE, opens the browser, and receives the code on the callback port.
    oauth = OAuth(client_id=os.environ["MCP_CLIENT_ID"], callback_port=urlparse(REDIRECT_URI).port)
    print(f"person: {await call(oauth)}")


asyncio.run(main())
