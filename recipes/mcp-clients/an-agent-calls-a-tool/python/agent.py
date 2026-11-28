"""An agent gets a token for one MCP server and calls its tools.

    python mcp-clients/an-agent-calls-a-tool/python/agent.py

Start an MCP server first, in another terminal.
"""

import asyncio
import base64
import json
import os

import requests
from fastmcp import Client
from fastmcp.client.transports import StreamableHttpTransport
from lumoauth import LumoAuthAgent

MCP_URL = os.environ.get("MCP_URL", "http://localhost:3000/mcp")

# 1. Without a token, the server answers 401 and says where its metadata is.
answer = requests.post(MCP_URL, json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"},
                       headers={"Accept": "application/json, text/event-stream"}, timeout=10)
print(f"no token: {answer.status_code} {answer.headers.get('WWW-Authenticate')}")

# 2. The agent asks LumoAuth for a token for this server. The address is the
#    resource of the request, and it becomes the audience of the token.
#    Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
agent = LumoAuthAgent()
token = agent.get_mcp_credential(MCP_URL).access_token
payload = token.split(".")[1]
claims = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
print(f"token: audience {claims['aud']}")


async def main() -> None:
    # 3. The agent calls a tool with the token.
    async with Client(StreamableHttpTransport(MCP_URL, auth=token)) as client:
        who = await client.call_tool("whoami", {})
        print(f"whoami: {who.content[0].text}")

        # 4. A refund needs a scope that the agent's capabilities do not cover.
        refund = await client.call_tool("refund", {"invoiceId": "INV-1001"}, raise_on_error=False)
        print(f"refund: {'refused: ' if refund.is_error else ''}{refund.content[0].text}")


asyncio.run(main())
