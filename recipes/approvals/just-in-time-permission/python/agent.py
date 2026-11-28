"""An agent asks a person for a permission that it lacks, for one task.

    python approvals/just-in-time-permission/python/agent.py
"""
from lumoauth import JITContext, LumoAuthAgent

# Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
agent = LumoAuthAgent()
if not agent.authenticate():
    raise SystemExit("The agent could not authenticate. Check its ID and its secret.")

jit = JITContext(agent)

# A task is the frame of the permission: the token works for this task only.
task_id = jit.create_task(name="Pay invoice INV-7741", task_type="finance")
print(f"task: {task_id}")

# The agent may read invoices. Approval is outside its capabilities, so a
# person decides. The call waits for the decision, for 5 minutes at most.
print("request: waiting for a person")
request = jit.request_permission(
    {"type": "invoices", "actions": ["approve"], "identifier": "INV-7741"},
    justification="The vendor Northwind Labs asked for payment of INV-7741.",
)
print(f"request: {request['status']}")

if request["status"] == "approved":
    # The token carries exactly the approved detail. Send it to the API that approves invoices.
    token = jit.get_token(request["request_id"])
    print(f"token: {token[:12]}… valid for {request['granted_ttl']} seconds")

# The end of the task ends the permission: LumoAuth revokes the token.
jit.complete_task()
print("task: completed")
