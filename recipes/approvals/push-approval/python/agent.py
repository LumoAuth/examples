"""Before a wire transfer, the agent asks a person on their phone and waits.

    python approvals/push-approval/python/agent.py
"""
import os

from lumoauth import LumoAuthAgent, require_approval
from lumoauth.errors import LumoAuthApprovalNotDeliveredError

# Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
agent = LumoAuthAgent()
if not agent.authenticate():
    raise SystemExit("The agent could not authenticate. Check its ID and its secret.")
approver = os.environ["APPROVER_EMAIL"]

print(f"asking {approver} on the phone")
try:
    # The call waits until the person answers, for 90 seconds at most.
    approval = require_approval(
        agent,
        task_id="wire-INV-7741",
        reason="Wire 4,500 USD to Northwind Labs for INV-7741",
        impact="high",
        on_behalf_of=approver,
        # The phone shows each entry as a row.
        meta={"amount": "4,500 USD", "vendor": "Northwind Labs", "invoice": "INV-7741"},
    )
    # "pending" after the wait means that nobody answered in time.
    status = approval.status
except LumoAuthApprovalNotDeliveredError as error:
    # The person has no phone with the LumoAuth app. Nothing waits for an answer.
    status = f"not delivered ({error.reason})"
print(f"approval: {status}")

# Only "approved" lets the agent act. Every other answer stops it.
print("wire: sent" if status == "approved" else "wire: not sent")
