#:package LumoAuth@1.7.0
#:property PublishAot=false
// The agent reports what each model call used, and stops when its budget
// is spent.
//
//   dotnet run agents/budgets/csharp/Budget.cs

using LumoAuth;
using LumoAuth.Errors;

// Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
var agent = LumoAgent.FromEnvironment();

var budget = await agent.BudgetAsync();
Console.WriteLine($"before: {budget.TokensUsedToday} of {budget.MaxTokensPerDay} tokens used today");

for (var call = 1; !budget.Exhausted; call++)
{
    // The model call is here. LumoAuth does not see it, so the agent reports
    // the tokens and the cost that the model provider returned.
    budget = (await agent.ReportUsageAsync(2000, 0.01)).Budget;
    Console.WriteLine($"model call {call}: 2000 tokens reported, {budget.TokensUsedToday} of {budget.MaxTokensPerDay} used");
}
Console.WriteLine("the budget is spent, so the agent stops");

// An agent that goes on is refused by the server: 429 with budget_exceeded.
try
{
    await agent.AskAsync("reports:read");
}
catch (LumoAuthRateLimitException e)
{
    var error = e.Body?.GetProperty("error").GetString();
    Console.WriteLine($"ask reports:read: refused with {error}, retry after {e.RetryAfter?.TotalSeconds:0} seconds");
}
