"""An agent calls a tool that needs approval, asks a person, and calls again.

    python mcp-servers/tools-that-need-approval/python/agent.py

Start the server first, in another terminal. The program waits until a
person approves the request in the portal.
"""

import asyncio
import json
import os
import re

import requests
from fastmcp import Client
from fastmcp.client.transports import StreamableHttpTransport
from fastmcp.exceptions import ToolError
from lumoauth import JITContext, LumoAuthAgent

MCP_URL = os.environ.get("MCP_URL", "http://localhost:3000/mcp")

# Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
agent = LumoAuthAgent()
if not agent.authenticate():
    raise SystemExit("The agent could not authenticate. Check its ID and its secret.")

# The normal token of the agent for this MCP server.
mcp_token = agent.get_mcp_token(MCP_URL)


async def refund(invoice_id: str, jit_token: str | None = None):
    """Calls the tool. Returns the result, or the detail that the server asks for."""
    # The approval travels in its own header, next to the normal token.
    headers = {"X-LumoAuth-Jit-Token": jit_token} if jit_token else {}
    async with Client(StreamableHttpTransport(MCP_URL, auth=mcp_token, headers=headers)) as client:
        try:
            result = await client.call_tool("refund", {"invoice_id": invoice_id})
            return result.content[0].text, None
        except ToolError as error:
            # The error text ends with the detail that the server asks for.
            # The hint is one object, or a list with one object in older package versions.
            hint = re.search(r"authorization_details_hint=(\[.*\]|\{.*\})", str(error))
            parsed = json.loads(hint.group(1)) if hint else None
            return None, parsed[0] if isinstance(parsed, list) else parsed


async def main() -> None:
    # 0. Without a token, the server answers 401 and says where its metadata is.
    answer = requests.post(MCP_URL, json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"},
                           headers={"Accept": "application/json, text/event-stream"}, timeout=10)
    print(f"no token: {answer.status_code} {answer.headers.get('WWW-Authenticate')}")

    # 1. With the normal token, the server names the approval that it needs.
    _, needed = await refund("INV-1001")
    print(f"refund INV-1001: needs approval for {json.dumps(needed)}")

    # 2. The agent asks for exactly that detail, for one task. A refund is
    #    outside its capabilities, so the call waits for a person.
    jit = JITContext(agent)
    task_id = jit.create_task(name="Refund invoice INV-1001", task_type="finance")
    print(f"task: {task_id}")
    print("request: waiting for a person")
    request = jit.request_permission(needed, justification="Northwind Labs was charged twice for INV-1001.")
    print(f"request: {request['status']}")

    if request["status"] == "approved":
        jit_token = jit.get_token(request["request_id"])

        # 3. The same call, now with the approval.
        result, needed = await refund("INV-1001", jit_token)
        print(f"refund INV-1001: {result or 'refused, needs ' + json.dumps(needed)}")

        # 4. The approval names one invoice. It does not cover another.
        result, needed = await refund("INV-1002", jit_token)
        print(f"refund INV-1002: {result or 'refused, needs ' + json.dumps(needed)}")

    # The end of the task ends the permission: LumoAuth revokes the token.
    jit.complete_task()
    print("task: completed")


asyncio.run(main())
