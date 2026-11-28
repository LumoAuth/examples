"""An agent that works in the background asks a named person to approve, with
the backchannel flow (CIBA), and polls for the token.

    python approvals/async-authorization/python/agent.py
"""
import base64
import json
import os
import time

import requests
from lumoauth import LumoAuthAgent

# Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
agent = LumoAuthAgent()
if not agent.authenticate():
    raise SystemExit("The agent could not authenticate. Check its ID and its secret.")
api = f"{agent.base_url}/orgs/{agent.org_id}/api/v1"
person = os.environ["USER_EMAIL"]

# The SDK has no call for this flow, so the two requests are plain HTTP.
# The request names the person, a message for them, and the detail of the action.
request = requests.post(
    f"{api}/oauth/bc-authorize",
    headers={"Authorization": f"Bearer {agent.access_token}"},
    data={
        "login_hint": person,
        "binding_message": "Send the Q3 report to the board list",
        "authorization_details": json.dumps(
            {"type": "email_access", "actions": ["send"], "identifier": "board@example.com"}
        ),
        "requested_ttl": 300,
    },
    timeout=30,
).json()
if "auth_req_id" not in request:
    raise SystemExit(f"The request was refused: {request}")
print(f"request: sent to {person}, valid for {request['expires_in']} seconds")

# Poll the token endpoint until a person decides or the request ends.
interval = request["interval"]
while True:
    time.sleep(interval)
    answer = requests.post(
        f"{api}/oauth/token",
        data={
            "grant_type": "urn:openid:params:grant-type:ciba",
            "auth_req_id": request["auth_req_id"],
            "client_id": os.environ["AGENT_CLIENT_ID"],
            "client_secret": os.environ["AGENT_CLIENT_SECRET"],
        },
        timeout=30,
    ).json()
    if answer.get("error") == "slow_down":
        interval += 5
    elif answer.get("error") != "authorization_pending":
        break

if "error" in answer:
    # access_denied: a person refused. expired_token: nobody decided in time.
    print(f"decision: {answer['error']}")
    raise SystemExit(1)

# The token is for exactly the approved detail. It names the person and the agent.
payload = answer["access_token"].split(".")[1]
claims = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
print("decision: approved")
print(f"token: valid for {answer['expires_in']} seconds")
print(f"detail: {json.dumps(answer['authorization_details'][0], separators=(',', ':'))}")
print(f"subject: {claims['sub']}")
print(f"actor: {claims['permissions']['act']['sub']}")
