"""Starts the Reports API, then calls it with a token for this API, with a
token for another API, and with no token.

    python oauth/verify-access-tokens/python/try.py
"""
import os
import threading
import time

import requests
import uvicorn

from api import app

port = int(os.environ.get("PORT", "4000"))
server = uvicorn.Server(uvicorn.Config(app, port=port, log_level="warning"))
threading.Thread(target=server.run, daemon=True).start()
while not server.started:
    time.sleep(0.05)


def token_for(resource: str) -> str:
    """A client asks for a token for one API: `resource` becomes the audience."""
    response = requests.post(
        f"{os.environ['LUMOAUTH_URL']}/orgs/{os.environ['LUMOAUTH_ORG_ID']}/api/v1/oauth/token",
        auth=(os.environ["CLIENT_ID"], os.environ["CLIENT_SECRET"]),
        data={"grant_type": "client_credentials", "scope": "reports:read", "resource": resource},
    )
    response.raise_for_status()
    return response.json()["access_token"]


def request(label: str, method: str, token: str | None = None) -> None:
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    response = requests.request(method, f"http://localhost:{port}/reports", headers=headers)
    # A refused request has `error` and `error_description` in its body, under "detail".
    print(f"{label} -> {response.status_code} {response.text if response.ok else ''}".rstrip())


mine = token_for(os.environ.get("API_RESOURCE", "https://reports.example.com"))
other = token_for("https://billing.example.com")
request("GET /reports, token for this API", "GET", mine)
request("POST /reports, the same token", "POST", mine)
request("GET /reports, token for another API", "GET", other)
request("GET /reports, no token", "GET")
server.should_exit = True
