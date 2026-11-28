# Before each action, the agent asks LumoAuth whether it may do it.
#
#   python agents/ask-before-acting/python/ask.py
from lumoauth import LumoAuthAgent

# Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
agent = LumoAuthAgent()

invoice = {"invoice": "INV-7741", "amount": 120}

for action in ["invoices:read", "invoices:refund"]:
    # The context describes this one action. LumoAuth passes it to your rules.
    answer = agent.ask(action, context=invoice)
    print(f"{action}: {'allowed' if answer['allowed'] else 'denied'}, decided by {answer['decided_by']}")
    print(f"  reason: {answer['reason']}")
    if not answer["allowed"]:
        # The agent stops here. It can show the reason to the person.
        print(f"  audit ID: {answer['audit_id']}")
