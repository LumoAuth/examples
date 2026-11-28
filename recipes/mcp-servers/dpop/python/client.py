"""An agent that holds a DPoP key. It gets a token that is bound to the key,
and sends a new proof with each request to the MCP server.

    python mcp-servers/dpop/python/client.py

Start the server first, in another terminal.
"""

import asyncio
import base64
import json
import os

import httpx2
import requests
from fastmcp import Client
from fastmcp.client.transports import StreamableHttpTransport
from lumoauth import LumoAuthAgent

MCP_URL = os.environ.get("MCP_URL", "http://localhost:3003/mcp")
LIST_TOOLS = {"jsonrpc": "2.0", "id": 1, "method": "tools/list"}
ACCEPT = {"Accept": "application/json, text/event-stream"}

# 1. Without a token, the challenge names the DPoP scheme and the algorithms.
answer = requests.post(MCP_URL, json=LIST_TOOLS, headers=ACCEPT, timeout=10)
print(f"no token: {answer.status_code} {answer.headers['WWW-Authenticate']}")

# 2. dpop=True makes a key for this run. A real agent loads its key from a
#    secret store (DpopKey.from_pem). The agent reads AGENT_CLIENT_ID and
#    AGENT_CLIENT_SECRET.
agent = LumoAuthAgent(dpop=True)

# The token request carries a proof, so LumoAuth binds the token to the key.
credential = agent.get_mcp_credential(MCP_URL)
payload = credential.access_token.split(".")[1]
claims = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
bound = "yes" if claims["cnf"]["jkt"] == agent.dpop.thumbprint else "no"
print(f"token: type {credential.token_type}, bound to the key of the agent: {bound}")


class DpopAuth(httpx2.Auth):
    """Adds "Authorization: DPoP <token>" and a new proof to each request."""

    def auth_flow(self, request):
        request.headers.update(credential.headers(request.method, str(request.url)))
        yield request


async def main() -> None:
    # 3. The MCP client sends every request through DpopAuth.
    async with Client(StreamableHttpTransport(MCP_URL, auth=DpopAuth())) as client:
        result = await client.call_tool("whoami")
        print("whoami:", result.content[0].text)


asyncio.run(main())

# 4. The same token without a proof, as somebody who copied it would send it.
copied = requests.post(
    MCP_URL,
    json=LIST_TOOLS,
    headers={**ACCEPT, "Authorization": f"Bearer {credential.access_token}"},
    timeout=10,
)
print(f"copied token: {copied.status_code} {copied.headers['WWW-Authenticate']}")
