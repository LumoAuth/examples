# The agent reports what each model call used, and stops when its budget
# is spent.
#
#   python agents/budgets/python/budget.py
from lumoauth import LumoAuthAgent, LumoAuthRateLimitError

# Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
agent = LumoAuthAgent()

budget = agent.get_budget_status()
print(f"before: {budget['tokens_used_today']} of {budget['max_tokens_per_day']} tokens used today")

call = 0
while not agent.is_budget_exhausted():
    call += 1
    # The model call is here. LumoAuth does not see it, so the agent reports
    # the tokens and the cost that the model provider returned.
    budget = agent.report_usage(tokens=2000, cost_usd=0.01)["budget"]
    print(f"model call {call}: 2000 tokens reported, {budget['tokens_used_today']} of {budget['max_tokens_per_day']} used")
print("the budget is spent, so the agent stops")

# An agent that goes on is refused by the server: 429 with budget_exceeded.
try:
    agent.ask("reports:read")
except LumoAuthRateLimitError as error:
    if error.body.get("error") != "budget_exceeded":
        raise
    print(f"ask reports:read: refused with budget_exceeded, retry after {error.retry_after:.0f} seconds")
