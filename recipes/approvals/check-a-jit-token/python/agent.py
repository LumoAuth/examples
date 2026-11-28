"""An agent gets a just-in-time token for one invoice, and calls the invoice
API with it: for that invoice, for another one, and after its task ends.

    python approvals/check-a-jit-token/python/agent.py
"""
import base64
import os

import requests
from lumoauth import JITContext, LumoAuthAgent

api_url = os.environ.get("INVOICE_API_URL", "http://localhost:3000")

# Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
agent = LumoAuthAgent()
if not agent.authenticate():
    raise SystemExit("The agent could not authenticate. Check its ID and its secret.")
jit = JITContext(agent)
jit.create_task(name="Pay invoice INV-7741", task_type="finance")

# A person decides. The call waits for the decision, for 5 minutes at most.
print("request: waiting for a person")
request = jit.request_permission(
    {"type": "invoices", "actions": ["approve"], "identifier": "INV-7741"},
    justification="The vendor Northwind Labs asked for payment of INV-7741.",
)
print(f"request: {request['status']}")
if request["status"] != "approved":
    jit.complete_task()
    raise SystemExit(1)
token = jit.get_token(request["request_id"])


def approve(invoice: str) -> None:
    answer = requests.post(f"{api_url}/invoices/{invoice}/approve", headers={"Authorization": f"Bearer {token}"}, timeout=30)
    body = answer.json()
    print(f"{invoice}: {answer.status_code} {body.get('status') or body.get('error')}")
    hint = answer.headers.get("Insufficient-Authorization-Details")
    if hint:
        print(f"  ask for: {base64.b64decode(hint).decode()}")


approve("INV-7741")  # the invoice that the person approved
approve("INV-7742")  # another invoice

# The end of the task ends the permission: LumoAuth revokes the token.
jit.complete_task()
print("task: completed")
approve("INV-7741")
