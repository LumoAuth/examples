# The agent reads its capabilities once, then checks each tool without a
# network call.
#
#   python agents/local-capability-checks/python/guard.py
from lumoauth import LumoAuthAgent, require_capability


class InvoiceClerk(LumoAuthAgent):
    # The decorator matches as the server does: invoices:* covers invoices:refund.
    @require_capability("invoices:refund")
    def refund_invoice(self):
        return "refunded"

    @require_capability("customers:read")
    def read_customer(self):
        return "read"

    @require_capability("customers:delete")
    def delete_customer(self):
        return "deleted"


# Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
agent = InvoiceClerk()

# The only request of the program. The agent keeps the answer.
capabilities = agent.get_agent_info()["capabilities"]
print(f"capabilities: {', '.join(capabilities)}")

for tool in (agent.refund_invoice, agent.read_customer, agent.delete_customer):
    try:
        tool()
        print(f"{tool.__name__}: ran")
    except PermissionError:
        print(f"{tool.__name__}: refused")
