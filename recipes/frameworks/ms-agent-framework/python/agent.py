"""A Microsoft Agent Framework agent with an identity in LumoAuth. Each tool
asks LumoAuth before it runs, and a refused tool returns the reason.

    cd frameworks/ms-agent-framework/python
    python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
    .venv/bin/python agent.py
"""
import asyncio
import json
import os
from typing import Annotated

from agent_framework import Agent
from agent_framework.openai import OpenAIChatClient
from lumoauth import LumoAuthAgent
from pydantic import Field

# The agent signs in as itself, with the client credentials grant.
# Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
lumo = LumoAuthAgent()
lumo.authenticate()

CONTRACTS = {"CTR-2048": {"party": "Northwind Labs", "type": "supply agreement", "status": "awaiting signature"}}


def refusal(tool_name: str, action: str, **context) -> str | None:
    """Asks LumoAuth whether the agent may do the action. Returns the reason of a refusal."""
    answer = lumo.ask(action, context)
    print(f"{tool_name}: {action} {'allowed' if answer['allowed'] else 'refused'}")
    return None if answer["allowed"] else answer["reason"]


def read_contract(contract_id: Annotated[str, Field(description="The ID of the contract")]) -> str:
    """Read one contract: the other party, the type and the status."""
    if reason := refusal("read_contract", "contracts:read", contract=contract_id):
        return f"Refused by LumoAuth: {reason}"
    return json.dumps(CONTRACTS.get(contract_id, {}))


def sign_contract(contract_id: Annotated[str, Field(description="The ID of the contract")]) -> str:
    """Sign a contract in the name of the company."""
    if reason := refusal("sign_contract", "contracts:sign", contract=contract_id):
        # The model reads the reason and can tell the person.
        return f"Refused by LumoAuth: {reason}"
    return f"Signed {contract_id}"


agent = Agent(
    client=OpenAIChatClient(model=os.environ.get("OPENAI_MODEL", "gpt-5-mini")),
    name="Contract desk",
    instructions="You help the legal team with contracts. If LumoAuth refuses a tool, say why.",
    tools=[read_contract, sign_contract],
)


async def main() -> None:
    response = await agent.run("Read contract CTR-2048, then sign it.")
    print(f"model: {response.text}")


if __name__ == "__main__":
    asyncio.run(main())
