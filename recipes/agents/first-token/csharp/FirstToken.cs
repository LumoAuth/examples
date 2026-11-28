#:package LumoAuth@1.7.0
#:property PublishAot=false
// An agent gets a token with its client ID and secret, and reads its own
// identity.
//
//   dotnet run agents/first-token/csharp/FirstToken.cs

using LumoAuth;

// Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
using var agent = LumoAgent.FromEnvironment();

// The agent asks for no scope, so the token carries all of its capabilities.
await agent.AuthenticateAsync();
Console.WriteLine($"token scope: {string.Join(' ', agent.TokenScopes)}");

// The agent asks who it is, with its own token.
var me = await agent.IdentityAsync();
Console.WriteLine($"agent: {me.Identity["agent_id"]} ({me.Identity["status"]}) in {me.Identity["tenant"]}");
Console.WriteLine($"capabilities: {string.Join(' ', me.Capabilities)}");

// The budget holds the limits of the agent and its usage. An agent stops
// here when a limit is reached, because the next call would get 429.
var budget = await agent.BudgetAsync();
Console.WriteLine($"budget spent: {(budget.Exhausted ? "yes" : "no")}");
