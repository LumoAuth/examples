"""Registers the agent of this starter, "Payments agent", and prints its credentials.

Run it once. A second run finds the agent and makes a new secret, and the old
secret stops. It needs LUMOAUTH_API_KEY, an API key of your organization with
the scopes admin:agents:read, admin:agents:write and admin:users:write.
"""

from __future__ import annotations

import os
import secrets

import requests

AGENT_NAME = "Payments agent"
OWNER_EMAIL = "maya.chen@example.com"


def call(method: str, path: str, **options) -> dict:
    """One call to the Admin API of the organization."""
    base = f"{os.environ['LUMOAUTH_URL'].rstrip('/')}/orgs/{os.environ['LUMOAUTH_ORG_ID']}/api/v1/admin"
    headers = {"X-API-Key": os.environ["LUMOAUTH_API_KEY"], "Accept": "application/json"}
    response = requests.request(method, base + path, headers=headers, timeout=30, **options)
    if not response.ok:
        raise SystemExit(f"{method} {path} answered {response.status_code}: {response.text}")
    return response.json()


def find(path: str, field: str, value: str) -> dict | None:
    """The item of a list whose field has the value, page by page."""
    page = 1
    while True:
        answer = call("GET", path, params={"page": page, "limit": 100})
        for item in answer["data"]:
            if item.get(field) == value:
                return item
        if not answer.get("pagination", {}).get("hasNextPage"):
            return None
        page += 1


def main() -> None:
    agent = find("/agents", "name", AGENT_NAME)
    if agent:
        # LumoAuth shows a secret once, so a second run asks for a new one.
        secret = call("POST", f"/agents/{agent['agentId']}/rotate-credentials")["data"]["clientSecret"]
    else:
        agent = call("POST", "/agents", json={
            "name": AGENT_NAME,
            "description": "Pays invoices by wire. A person approves each wire.",
            "identityType": "client_secret",
            "capabilities": ["invoices:read"],
        })["data"]
        secret = agent["clientSecret"]

    # The owner of an agent cannot approve its requests, and the owner is the person
    # who registers it: you. Give the agent to another person, so that you can approve.
    owner = find("/users", "email", OWNER_EMAIL) or call("POST", "/users", json={
        "email": OWNER_EMAIL,
        "name": "Maya Chen",
        # Nobody signs in as this sample user, so nobody needs the password.
        "password": secrets.token_urlsafe(18) + "#Aa1",
        "emailVerified": True,
    })["data"]
    call("PATCH", f"/agents/{agent['agentId']}", json={"ownerId": owner["id"]})

    print(f"# Agent \"{AGENT_NAME}\", owner {OWNER_EMAIL}. Put these lines in .env:")
    print(f"AGENT_CLIENT_ID={agent['agentId']}")
    print(f"AGENT_CLIENT_SECRET={secret}")


if __name__ == "__main__":
    main()
